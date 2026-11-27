import type { ProviderId } from '@/domain/football/models';
import type { RequestPriority } from './football-data-provider';

export type BudgetDecision =
  | { readonly allowed: true; readonly usedToday: number; readonly dailyLimit: number }
  | {
      readonly allowed: false;
      readonly reason: 'daily_limit' | 'minute_limit';
      readonly usedToday: number;
      readonly dailyLimit: number;
      /** Seconds until the limiting window resets. */
      readonly retryAfterSeconds: number;
    };

/**
 * Shared request budget for an external provider. Implementations must be safe
 * across concurrent serverless instances.
 */
export interface RequestBudget {
  /** Atomically reserve one request, or refuse. */
  tryConsume(provider: ProviderId, priority: RequestPriority): Promise<BudgetDecision>;
  /** Align our counter with the provider's own `remaining` figure (never lowers usage). */
  reportProviderRemaining(provider: ProviderId, remainingToday: number): Promise<void>;
}

export interface RequestBudgetLimits {
  readonly dailyLimit: number;
  readonly perMinuteLimit: number;
}

/** Share of the daily limit each priority may consume. */
export const PRIORITY_SHARE: Readonly<Record<RequestPriority, number>> = {
  critical: 1,
  normal: 0.85,
  low: 0.6,
};

export function effectiveDailyLimit(dailyLimit: number, priority: RequestPriority): number {
  return Math.floor(dailyLimit * PRIORITY_SHARE[priority]);
}
