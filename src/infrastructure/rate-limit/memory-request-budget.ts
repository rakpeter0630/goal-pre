import type { ProviderId } from '@/domain/football/models';
import type { RequestPriority } from '@/application/ports/football-data-provider';
import type { BudgetDecision, RequestBudget, RequestBudgetLimits } from '@/application/ports/request-budget';
import { effectiveDailyLimit } from '@/application/ports/request-budget';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

interface Usage {
  dayStart: number;
  day: number;
  minuteStart: number;
  minute: number;
}

/**
 * Single-process budget (tests and local development only).
 * Production uses `SupabaseRequestBudget`, which is shared across instances.
 * Days reset at 00:00 UTC, matching API-Football.
 */
export class MemoryRequestBudget implements RequestBudget {
  private readonly usage = new Map<ProviderId, Usage>();

  constructor(
    private readonly limits: RequestBudgetLimits,
    private readonly now: () => number = Date.now,
  ) {}

  async tryConsume(provider: ProviderId, priority: RequestPriority): Promise<BudgetDecision> {
    const usage = this.current(provider);
    const dailyLimit = effectiveDailyLimit(this.limits.dailyLimit, priority);
    const now = this.now();

    if (usage.day >= dailyLimit) {
      return {
        allowed: false,
        reason: 'daily_limit',
        usedToday: usage.day,
        dailyLimit,
        retryAfterSeconds: Math.ceil((usage.dayStart + DAY_MS - now) / 1000),
      };
    }
    if (usage.minute >= this.limits.perMinuteLimit) {
      return {
        allowed: false,
        reason: 'minute_limit',
        usedToday: usage.day,
        dailyLimit,
        retryAfterSeconds: Math.max(1, Math.ceil((usage.minuteStart + MINUTE_MS - now) / 1000)),
      };
    }

    usage.day += 1;
    usage.minute += 1;
    return { allowed: true, usedToday: usage.day, dailyLimit };
  }

  async reportProviderRemaining(provider: ProviderId, remainingToday: number): Promise<void> {
    const usage = this.current(provider);
    usage.day = Math.max(usage.day, this.limits.dailyLimit - remainingToday);
  }

  private current(provider: ProviderId): Usage {
    const now = this.now();
    const dayStart = now - (now % DAY_MS);
    const minuteStart = now - (now % MINUTE_MS);
    let usage = this.usage.get(provider);
    if (!usage) {
      usage = { dayStart, day: 0, minuteStart, minute: 0 };
      this.usage.set(provider, usage);
    }
    if (usage.dayStart !== dayStart) {
      usage.dayStart = dayStart;
      usage.day = 0;
    }
    if (usage.minuteStart !== minuteStart) {
      usage.minuteStart = minuteStart;
      usage.minute = 0;
    }
    return usage;
  }
}

/** Budget that never refuses: for the mock provider, which makes no external calls. */
export const unlimitedRequestBudget: RequestBudget = {
  tryConsume: async () => ({ allowed: true, usedToday: 0, dailyLimit: Number.POSITIVE_INFINITY }),
  reportProviderRemaining: async () => undefined,
};
