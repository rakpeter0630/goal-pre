import { ProviderError, type ProviderErrorCode } from '@/application/errors/provider-error';
import type { Cache } from '@/application/ports/cache';
import type { ProviderMetricsSnapshot, RequestPriority } from '@/application/ports/football-data-provider';
import type { Logger } from '@/application/ports/logger';
import { silentLogger } from '@/application/ports/logger';
import type { RequestBudget } from '@/application/ports/request-budget';
import type { ProviderId } from '@/domain/football/models';
import { DEFAULT_RETRY_POLICY, withRetry, type RetryHooks, type RetryPolicy } from '@/infrastructure/http/retry';
import { envelopeSchema } from './schemas';
import { fetchTransport, type HttpResponse, type HttpTransport } from './transport';

export const API_FOOTBALL_BASE_URL = 'https://v3.football.api-sports.io';

export type ApiFootballEndpoint = '/leagues' | '/teams' | '/fixtures' | '/fixtures/lineups' | '/standings' | '/injuries';

export type QueryParams = Readonly<Record<string, string | number | undefined>>;

export interface ApiFootballEnvelope {
  readonly response: readonly unknown[];
  readonly paging: { readonly current: number; readonly total: number } | null;
}

export interface ApiFootballRequestOptions {
  readonly ttlSeconds: number;
  readonly priority: RequestPriority;
  readonly forceRefresh?: boolean;
}

export interface ApiFootballClientConfig {
  readonly apiKey: string;
  readonly cache: Cache;
  readonly budget: RequestBudget;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly transport?: HttpTransport;
  readonly retryPolicy?: RetryPolicy;
  readonly retryHooks?: RetryHooks;
  readonly logger?: Logger;
  readonly providerId?: ProviderId;
}

/** Bump to invalidate every cached API-Football response after a format change. */
const CACHE_VERSION = 'v1';

export function buildCacheKey(endpoint: ApiFootballEndpoint, params: QueryParams): string {
  return `api-football:${CACHE_VERSION}:${endpoint}?${buildQueryString(params)}`;
}

function buildQueryString(params: QueryParams): string {
  return Object.entries(params)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/** API-Football reports errors in a 200 response body as `[]`, `{}` or `{ key: message }`. */
function errorEntries(errors: unknown): [string, string][] {
  if (Array.isArray(errors)) return errors.map((value, index) => [String(index), String(value)]);
  if (errors && typeof errors === 'object') {
    return Object.entries(errors).map(([key, value]) => [key, String(value)]);
  }
  return [];
}

const ERROR_KEY_CODES: Readonly<Record<string, ProviderErrorCode>> = {
  token: 'auth',
  access: 'auth',
  plan: 'plan_restricted',
  requests: 'quota_exhausted',
  ratelimit: 'rate_limited',
};

/**
 * Low-level API-Football HTTP client.
 *
 * For each request it: serves from cache → reserves budget → calls with a timeout →
 * classifies errors → retries transient failures → caches successful responses.
 * The API key is only ever placed in a request header. It is never logged,
 * never part of a cache key, and never included in an error message.
 */
export class ApiFootballClient {
  private readonly providerId: ProviderId;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly transport: HttpTransport;
  private readonly retryPolicy: RetryPolicy;
  private readonly logger: Logger;

  private requestCount = 0;
  private cacheHitCount = 0;
  private lastQuotaRemaining: number | null = null;

  constructor(private readonly config: ApiFootballClientConfig) {
    if (!config.apiKey) throw new Error('ApiFootballClient requires an API key');
    this.providerId = config.providerId ?? 'api-football';
    this.baseUrl = (config.baseUrl ?? API_FOOTBALL_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.transport = config.transport ?? fetchTransport;
    this.retryPolicy = config.retryPolicy ?? DEFAULT_RETRY_POLICY;
    this.logger = config.logger ?? silentLogger;
  }

  metrics(): ProviderMetricsSnapshot {
    return { requests: this.requestCount, cacheHits: this.cacheHitCount, quotaRemaining: this.lastQuotaRemaining };
  }

  async get(endpoint: ApiFootballEndpoint, params: QueryParams, options: ApiFootballRequestOptions): Promise<ApiFootballEnvelope> {
    const cacheKey = buildCacheKey(endpoint, params);

    if (!options.forceRefresh) {
      const cached = await this.readCache(cacheKey);
      if (cached) {
        this.cacheHitCount++;
        this.logger.debug('api-football cache hit', { endpoint, params });
        return cached;
      }
    }

    const envelope = await withRetry(() => this.request(endpoint, params, options.priority), this.retryPolicy, {
      ...this.config.retryHooks,
      onRetry: (info) => {
        this.logger.warn('api-football request retry', {
          endpoint,
          attempt: info.attempt,
          delayMs: info.delayMs,
          error: info.error instanceof Error ? info.error.message : String(info.error),
        });
        this.config.retryHooks?.onRetry?.(info);
      },
    });

    await this.writeCache(cacheKey, envelope, options.ttlSeconds);
    return envelope;
  }

  private async request(endpoint: ApiFootballEndpoint, params: QueryParams, priority: RequestPriority): Promise<ApiFootballEnvelope> {
    const decision = await this.config.budget.tryConsume(this.providerId, priority);
    if (!decision.allowed) {
      const base = { provider: this.providerId, endpoint, retryAfterMs: decision.retryAfterSeconds * 1000 };
      if (decision.reason === 'minute_limit') {
        throw new ProviderError('rate_limited', 'Per-minute request limit reached', base);
      }
      throw new ProviderError(
        'quota_exhausted',
        `Daily request budget reached for ${priority} priority (${decision.usedToday}/${decision.dailyLimit})`,
        base,
      );
    }

    this.requestCount++;
    const query = buildQueryString(params);
    const url = `${this.baseUrl}${endpoint}${query ? `?${query}` : ''}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: HttpResponse;
    let body: unknown;
    try {
      response = await this.transport({
        url,
        headers: { 'x-apisports-key': this.config.apiKey, accept: 'application/json' },
        signal: controller.signal,
      });
      await this.recordQuota(response);
      this.throwForHttpStatus(response, endpoint);
      body = await response.json();
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      if (controller.signal.aborted) {
        throw new ProviderError('timeout', `Request timed out after ${this.timeoutMs} ms`, {
          provider: this.providerId,
          endpoint,
          cause: error,
        });
      }
      if (error instanceof SyntaxError) {
        throw new ProviderError('invalid_response', 'Response body is not valid JSON', {
          provider: this.providerId,
          endpoint,
          cause: error,
        });
      }
      throw new ProviderError('network', 'Network error contacting API-Football', {
        provider: this.providerId,
        endpoint,
        cause: error,
      });
    } finally {
      clearTimeout(timer);
    }

    return this.parseEnvelope(body, endpoint);
  }

  private throwForHttpStatus(response: HttpResponse, endpoint: ApiFootballEndpoint): void {
    const { status } = response;
    if (status >= 200 && status < 300) return;

    const base = { provider: this.providerId, endpoint, status } as const;
    if (status === 401 || status === 403) {
      throw new ProviderError('auth', `API-Football rejected the API key (HTTP ${status})`, base);
    }
    if (status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
      throw new ProviderError('rate_limited', 'API-Football rate limit (HTTP 429)', {
        ...base,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      });
    }
    if (status >= 500) throw new ProviderError('server_error', `API-Football server error (HTTP ${status})`, base);
    throw new ProviderError('http_error', `Unexpected HTTP status ${status}`, base);
  }

  private parseEnvelope(body: unknown, endpoint: ApiFootballEndpoint): ApiFootballEnvelope {
    const parsed = envelopeSchema.safeParse(body);
    if (!parsed.success) {
      throw new ProviderError('invalid_response', 'Unexpected API-Football response shape', {
        provider: this.providerId,
        endpoint,
        details: parsed.error.issues.slice(0, 5),
      });
    }

    const errors = errorEntries(parsed.data.errors);
    if (errors.length > 0) {
      const [firstKey] = errors[0] ?? ['', ''];
      const code = ERROR_KEY_CODES[firstKey.toLowerCase()] ?? 'api_error';
      throw new ProviderError(code, errors.map(([key, message]) => `${key}: ${message}`).join('; '), {
        provider: this.providerId,
        endpoint,
        details: Object.fromEntries(errors),
        // The provider gives no Retry-After for per-minute limits; the window is one minute.
        ...(code === 'rate_limited' ? { retryAfterMs: 10_000 } : {}),
      });
    }

    return { response: parsed.data.response, paging: parsed.data.paging ?? null };
  }

  private async recordQuota(response: HttpResponse): Promise<void> {
    const remaining = Number(response.headers.get('x-ratelimit-requests-remaining'));
    if (!response.headers.get('x-ratelimit-requests-remaining') || !Number.isFinite(remaining)) return;
    this.lastQuotaRemaining = remaining;
    try {
      await this.config.budget.reportProviderRemaining(this.providerId, remaining);
    } catch (error) {
      this.logger.warn('failed to record provider quota', { error: String(error) });
    }
  }

  private async readCache(key: string): Promise<ApiFootballEnvelope | undefined> {
    try {
      return await this.config.cache.get<ApiFootballEnvelope>(key);
    } catch (error) {
      this.logger.warn('api-football cache read failed', { key, error: String(error) });
      return undefined;
    }
  }

  private async writeCache(key: string, envelope: ApiFootballEnvelope, ttlSeconds: number): Promise<void> {
    try {
      await this.config.cache.set(key, envelope, ttlSeconds);
    } catch (error) {
      this.logger.warn('api-football cache write failed', { key, error: String(error) });
    }
  }
}
