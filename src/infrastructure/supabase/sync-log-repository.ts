import 'server-only';

import type { SyncLogRepository, SyncRunCompletion, SyncRunStart } from '@/application/ports/sync-log-repository';
import type { ServiceSupabaseClient } from './service-client';

/** Writes sync history to `api_sync_logs`. */
export class SupabaseSyncLogRepository implements SyncLogRepository {
  constructor(private readonly db: ServiceSupabaseClient) {}

  async start(run: SyncRunStart): Promise<string> {
    const { data, error } = await this.db
      .from('api_sync_logs')
      .insert({
        provider: run.provider,
        job_name: run.jobName,
        status: 'running',
        triggered_by: run.triggeredBy,
        triggered_by_user: run.triggeredByUserId,
        league_id: run.leagueId,
        season_id: run.seasonId,
        started_at: run.startedAt.toISOString(),
        metadata: run.metadata,
      })
      .select('id')
      .single();
    if (error) throw new Error(`api_sync_logs insert failed: ${error.message}`);
    return data.id;
  }

  async complete(runId: string, completion: SyncRunCompletion): Promise<void> {
    const { error } = await this.db
      .from('api_sync_logs')
      .update({
        status: completion.status,
        finished_at: completion.finishedAt.toISOString(),
        duration_ms: completion.durationMs,
        request_count: completion.requestCount,
        records_fetched: completion.recordsFetched,
        records_inserted: completion.recordsInserted,
        records_updated: completion.recordsUpdated,
        records_failed: completion.recordsFailed,
        quota_remaining: completion.quotaRemaining,
        // The table requires a message for failed runs.
        error_message: completion.errorMessage ?? (completion.status === 'failed' ? 'Unknown error' : null),
        error_details: completion.errorDetails ?? null,
        metadata: completion.metadata,
      })
      .eq('id', runId);
    if (error) throw new Error(`api_sync_logs update failed: ${error.message}`);
  }
}
