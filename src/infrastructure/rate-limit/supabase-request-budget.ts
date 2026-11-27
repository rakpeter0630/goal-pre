import 'server-only';

import type { RequestPriority } from '@/application/ports/football-data-provider';
import type { BudgetDecision, RequestBudget, RequestBudgetLimits } from '@/application/ports/request-budget';
import { effectiveDailyLimit } from '@/application/ports/request-budget';
import type { ProviderId } from '@/domain/football/models';
import type { ServiceSupabaseClient } from '@/infrastructure/supabase/service-client';

/**
 * Request budget shared by every serverless instance, backed by the atomic
 * `consume_api_request` Postgres function. Fails closed: if the counter cannot
 * be read, no request is made.
 */
export class SupabaseRequestBudget implements RequestBudget {
  constructor(
    private readonly db: ServiceSupabaseClient,
    private readonly limits: RequestBudgetLimits,
  ) {}

  async tryConsume(provider: ProviderId, priority: RequestPriority): Promise<BudgetDecision> {
    const dailyLimit = effectiveDailyLimit(this.limits.dailyLimit, priority);
    const { data, error } = await this.db.rpc('consume_api_request', {
      p_provider: provider,
      p_daily_limit: dailyLimit,
      p_minute_limit: this.limits.perMinuteLimit,
    });
    if (error) throw new Error(`consume_api_request failed: ${error.message}`);

    const row = data[0];
    if (!row) throw new Error('consume_api_request returned no row');
    if (row.allowed) return { allowed: true, usedToday: row.used_today, dailyLimit };
    return {
      allowed: false,
      reason: row.reason === 'minute_limit' ? 'minute_limit' : 'daily_limit',
      usedToday: row.used_today,
      dailyLimit,
      retryAfterSeconds: row.retry_after_seconds,
    };
  }

  async reportProviderRemaining(provider: ProviderId, remainingToday: number): Promise<void> {
    const { error } = await this.db.rpc('record_provider_quota', {
      p_provider: provider,
      p_daily_limit: this.limits.dailyLimit,
      p_remaining: remainingToday,
    });
    if (error) throw new Error(`record_provider_quota failed: ${error.message}`);
  }
}
