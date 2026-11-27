export type SyncTrigger = 'cron' | 'admin' | 'system';
export type SyncOutcomeStatus = 'success' | 'partial' | 'failed';

export interface SyncRunStart {
  /** Provider id (e.g. `api-football`) or `goalpredict` for internal jobs. */
  readonly provider: string;
  readonly jobName: string;
  readonly triggeredBy: SyncTrigger;
  readonly triggeredByUserId: string | null;
  readonly leagueId: string | null;
  readonly seasonId: string | null;
  readonly startedAt: Date;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface SyncRunCompletion {
  readonly status: SyncOutcomeStatus;
  readonly finishedAt: Date;
  readonly durationMs: number;
  readonly requestCount: number;
  readonly recordsFetched: number;
  readonly recordsInserted: number;
  readonly recordsUpdated: number;
  readonly recordsFailed: number;
  readonly quotaRemaining: number | null;
  readonly errorMessage: string | null;
  readonly errorDetails: unknown;
  readonly metadata: Readonly<Record<string, unknown>>;
}

/** Persists sync history (the `api_sync_logs` table). */
export interface SyncLogRepository {
  start(run: SyncRunStart): Promise<string>;
  complete(runId: string, completion: SyncRunCompletion): Promise<void>;
}
