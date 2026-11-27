import type { ProviderId } from '@/domain/football/models';

export type ProviderErrorCode =
  /** DNS / connection / TLS failure. */
  | 'network'
  /** The request exceeded the configured timeout. */
  | 'timeout'
  /** Missing or rejected API key. */
  | 'auth'
  /** The provider plan does not include this endpoint or season. */
  | 'plan_restricted'
  /** Short-term rate limit (per minute) hit; safe to retry later. */
  | 'rate_limited'
  /** Daily request budget exhausted (ours or the provider's); do not retry today. */
  | 'quota_exhausted'
  /** Provider returned 5xx. */
  | 'server_error'
  /** Unexpected non-success HTTP status. */
  | 'http_error'
  /** Response body did not match the expected envelope. */
  | 'invalid_response'
  /** Provider reported an error we do not classify further. */
  | 'api_error';

const RETRYABLE: ReadonlySet<ProviderErrorCode> = new Set(['network', 'timeout', 'rate_limited', 'server_error']);

export interface ProviderErrorOptions {
  readonly provider: ProviderId;
  readonly endpoint?: string;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly details?: unknown;
  readonly cause?: unknown;
}

export class ProviderError extends Error {
  override readonly name = 'ProviderError';
  readonly code: ProviderErrorCode;
  readonly provider: ProviderId;
  readonly endpoint: string | null;
  readonly status: number | null;
  readonly retryAfterMs: number | null;
  readonly details: unknown;

  constructor(code: ProviderErrorCode, message: string, options: ProviderErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.provider = options.provider;
    this.endpoint = options.endpoint ?? null;
    this.status = options.status ?? null;
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.details = options.details;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.code);
  }
}

export function isProviderError(error: unknown, code?: ProviderErrorCode): error is ProviderError {
  return error instanceof ProviderError && (code === undefined || error.code === code);
}
