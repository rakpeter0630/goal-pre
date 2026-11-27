import { ProviderError } from '@/application/errors/provider-error';
import type { Cache } from '@/application/ports/cache';
import type { ProviderMetricsSnapshot, RequestPriority } from '@/application/ports/football-data-provider';
import type { Logger } from '@/application/ports/logger';
import { silentLogger } from '@/application/ports/logger';
import type { RequestBudget } from '@/application/ports/request-budget';
import type { ProviderId } from '@/domain/football/models';
import { DEFAULT_RETRY_POLICY, withRetry, type RetryHooks, type RetryPolicy } from '@/infrastructure/http/retry';
import { fetchTransport, type HttpResponse, type HttpTransport } from '../api-football/transport';
import { errorBodySchema } from './schemas';

export const FOOTBALL_DATA_BASE_URL = 'https://api.football-data.org/v4';

export type QueryParams = Readonly<Record<string, string | number | undefined>>;

export interface FootballDataRequestOptions {
  readonly ttlSeconds: number;
  readonly priority: RequestPriority;
  readonly forceRefresh?: boolean;
}

export interface FootballDataClientConfig {
  readonly apiKey: string;
  readonly cache: Cache;
  readonly budget: RequestBudget;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly transport?: HttpTransport;
  readonly retryPolicy?: RetryPolicy;
  readonly retryHooks?: RetryHooks;
  readonly logger?: Logger;
}

/**
 * The free tier allows 10 requests per minute and resets the counter up to a
 * minute later, so a rate-limited request is worth waiting for.
 */
export const FOOTBALL_DATA_RETRY_POLICY: RetryPolicy = { ...DEFAULT_RETRY_POLICY, maxAttempts: 4, maxRetryAfterMs: 65_000 };

/** Bump to invalidate every cached football-data.org response after a format change. */
const CACHE_VERSION = 'v1';

export function buildCacheKey(path: string, params: QueryParams): string {
  return `football-data:${CACHE_VERSION}:${path}?${buildQueryString(params)}`;
}

function buildQueryString(params: QueryParams): string {
  return Object.entries(params)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}

/**
 * Low-level football-data.org HTTP client. Same pipeline as the API-Football
 * client: cache → budget → request with timeout → classify errors → retry → cache.
 * The API key is only ever placed in the `X-Auth-Token` header.
 */
export class FootballDataClient {
  private readonly providerId: ProviderId = 'football-data';
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly transport: HttpTransport;
  private readonly retryPolicy: RetryPolicy;
  private readonly logger: Logger;

  private requestCount = 0;
  private cacheHitCount = 0;

  constructor(private readonly config: FootballDataClientConfig) {
    if (!config.apiKey) throw new Error('FootballDataClient requires an API key');
    this.baseUrl = (config.baseUrl ?? FOOTBALL_DATA_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.transport = config.transport ?? fetchTransport;
    this.retryPolicy = config.retryPolicy ?? FOOTBALL_DATA_RETRY_POLICY;
    this.logger = config.logger ?? silentLogger;
  }

  /** football-data.org has no daily quota, so there is no remaining count to report. */
  metrics(): ProviderMetricsSnapshot {
    return { requests: this.requestCount, cacheHits: this.cacheHitCount, quotaRemaining: null };
  }

  async get(path: string, params: QueryParams, options: FootballDataRequestOptions): Promise<unknown> {
    const cacheKey = buildCacheKey(path, params);

    if (!options.forceRefresh) {
      const cached = await this.readCache(cacheKey);
      if (cached !== undefined) {
        this.cacheHitCount++;
        this.logger.debug('football-data cache hit', { path, params });
        return cached;
      }
    }

    const body = await withRetry(() => this.request(path, params, options.priority), this.retryPolicy, {
      ...this.config.retryHooks,
      onRetry: (info) => {
        this.logger.warn('football-data request retry', {
          path,
          attempt: info.attempt,
          delayMs: info.delayMs,
          error: info.error instanceof Error ? info.error.message : String(info.error),
        });
        this.config.retryHooks?.onRetry?.(info);
      },
    });

    await this.writeCache(cacheKey, body, options.ttlSeconds);
    return body;
  }

  private async request(path: string, params: QueryParams, priority: RequestPriority): Promise<unknown> {
    const decision = await this.config.budget.tryConsume(this.providerId, priority);
    if (!decision.allowed) {
      const base = { provider: this.providerId, endpoint: path, retryAfterMs: decision.retryAfterSeconds * 1000 };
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
    const url = `${this.baseUrl}${path}${query ? `?${query}` : ''}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.transport({
        url,
        headers: { 'x-auth-token': this.config.apiKey, accept: 'application/json' },
        signal: controller.signal,
      });
      const body: unknown = await response.json();
      this.throwForHttpStatus(response, path, body);
      return body;
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      if (controller.signal.aborted) {
        throw new ProviderError('timeout', `Request timed out after ${this.timeoutMs} ms`, {
          provider: this.providerId,
          endpoint: path,
          cause: error,
        });
      }
      if (error instanceof SyntaxError) {
        throw new ProviderError('invalid_response', 'Response body is not valid JSON', {
          provider: this.providerId,
          endpoint: path,
          cause: error,
        });
      }
      throw new ProviderError('network', 'Network error contacting football-data.org', {
        provider: this.providerId,
        endpoint: path,
        cause: error,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private throwForHttpStatus(response: HttpResponse, path: string, body: unknown): void {
    const { status } = response;
    if (status >= 200 && status < 300) return;

    const message = errorBodySchema.safeParse(body).data?.message ?? `HTTP ${status}`;
    const base = { provider: this.providerId, endpoint: path, status } as const;
    if (status === 401 || /token/i.test(message)) {
      throw new ProviderError('auth', `football-data.org rejected the API key: ${message}`, base);
    }
    if (status === 403) throw new ProviderError('plan_restricted', message, base);
    if (status === 429) {
      const reset = Number(response.headers.get('x-requestcounter-reset'));
      throw new ProviderError('rate_limited', 'football-data.org rate limit (HTTP 429)', {
        ...base,
        retryAfterMs: Number.isFinite(reset) && reset >= 0 ? (reset + 1) * 1000 : 60_000,
      });
    }
    if (status >= 500) throw new ProviderError('server_error', `football-data.org server error (HTTP ${status})`, base);
    throw new ProviderError('http_error', `${message} (HTTP ${status})`, base);
  }

  private async readCache(key: string): Promise<unknown> {
    try {
      return await this.config.cache.get<unknown>(key);
    } catch (error) {
      this.logger.warn('football-data cache read failed', { key, error: String(error) });
      return undefined;
    }
  }

  private async writeCache(key: string, body: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.config.cache.set(key, body, ttlSeconds);
    } catch (error) {
      this.logger.warn('football-data cache write failed', { key, error: String(error) });
    }
  }
}
