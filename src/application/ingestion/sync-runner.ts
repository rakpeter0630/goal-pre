import { isProviderError } from '@/application/errors/provider-error';
import type { ProviderMetricsSnapshot, SkippedRecord } from '@/application/ports/football-data-provider';
import type { UpsertCounts } from '@/application/ports/football-data-repository';
import type { Logger } from '@/application/ports/logger';
import { silentLogger } from '@/application/ports/logger';
import type { SyncLogRepository, SyncOutcomeStatus, SyncTrigger } from '@/application/ports/sync-log-repository';

const MAX_RECORDED_ISSUES = 25;

/** Whatever a job draws data from: a football provider, or the app itself for internal jobs. */
export interface JobSource {
  readonly id: string;
  metrics(): ProviderMetricsSnapshot;
}

/** Source for jobs that make no external requests (predictions, reconciliation). */
export const INTERNAL_SOURCE: JobSource = {
  id: 'goalpredict',
  metrics: () => ({ requests: 0, cacheHits: 0, quotaRemaining: null }),
};

export interface SyncTriggerInfoLike {
  readonly triggeredBy: SyncTrigger;
  readonly triggeredByUserId?: string | null;
}

export interface SyncJobSpec {
  readonly jobName: string;
  readonly triggeredBy: SyncTrigger;
  readonly triggeredByUserId?: string | null;
  readonly leagueId?: string | null;
  readonly seasonId?: string | null;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface SyncIssue {
  readonly scope: string;
  readonly message: string;
  readonly code?: string;
}

/** Mutable counters a job updates while it runs. */
export class SyncContext {
  fetched = 0;
  inserted = 0;
  updated = 0;
  failed = 0;
  readonly issues: SyncIssue[] = [];
  readonly skipped: (SkippedRecord & { readonly scope: string })[] = [];
  readonly metadata: Record<string, unknown> = {};

  recordFetched(count: number): void {
    this.fetched += count;
  }

  recordUpsert(counts: UpsertCounts): void {
    this.inserted += counts.inserted;
    this.updated += counts.updated;
  }

  recordSkipped(scope: string, skipped: readonly SkippedRecord[]): void {
    this.failed += skipped.length;
    for (const record of skipped) {
      if (this.skipped.length >= MAX_RECORDED_ISSUES) break;
      this.skipped.push({ scope, ...record });
    }
  }

  /** A failure of one unit of work (e.g. one league) that does not abort the job. */
  recordIssue(scope: string, error: unknown): void {
    this.failed += 1;
    if (this.issues.length < MAX_RECORDED_ISSUES) {
      this.issues.push({
        scope,
        message: error instanceof Error ? error.message : String(error),
        ...(isProviderError(error) ? { code: error.code } : {}),
      });
    }
  }
}

export interface SyncRunReport {
  readonly runId: string;
  readonly jobName: string;
  readonly status: SyncOutcomeStatus;
  readonly durationMs: number;
  readonly requestCount: number;
  readonly cacheHits: number;
  readonly recordsFetched: number;
  readonly recordsInserted: number;
  readonly recordsUpdated: number;
  readonly recordsFailed: number;
  readonly quotaRemaining: number | null;
  readonly errorMessage: string | null;
}

/**
 * Wraps a sync job: opens an `api_sync_logs` row, runs the job, and closes the
 * row with counts, request usage and outcome, including when the job throws.
 */
export class SyncRunner {
  constructor(
    private readonly logs: SyncLogRepository,
    private readonly provider: JobSource,
    private readonly logger: Logger = silentLogger,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async run(spec: SyncJobSpec, work: (ctx: SyncContext) => Promise<void>): Promise<SyncRunReport> {
    const startedAt = this.clock();
    const before = this.provider.metrics();
    const runId = await this.logs.start({
      provider: this.provider.id,
      jobName: spec.jobName,
      triggeredBy: spec.triggeredBy,
      triggeredByUserId: spec.triggeredByUserId ?? null,
      leagueId: spec.leagueId ?? null,
      seasonId: spec.seasonId ?? null,
      startedAt,
      metadata: { params: spec.params ?? {} },
    });

    const ctx = new SyncContext();
    let fatal: unknown = null;
    try {
      await work(ctx);
    } catch (error) {
      fatal = error;
      this.logger.error('sync job failed', { jobName: spec.jobName, runId, error: String(error) });
    }

    const finishedAt = this.clock();
    const after = this.provider.metrics();
    const status: SyncOutcomeStatus = fatal ? 'failed' : ctx.failed > 0 || ctx.issues.length > 0 ? 'partial' : 'success';
    const errorMessage = fatal
      ? fatal instanceof Error
        ? fatal.message
        : String(fatal)
      : ctx.issues.length > 0
        ? `${ctx.issues.length} unit(s) failed: ${ctx.issues[0]?.message ?? ''}`
        : null;

    const report: SyncRunReport = {
      runId,
      jobName: spec.jobName,
      status,
      durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
      requestCount: after.requests - before.requests,
      cacheHits: after.cacheHits - before.cacheHits,
      recordsFetched: ctx.fetched,
      recordsInserted: ctx.inserted,
      recordsUpdated: ctx.updated,
      recordsFailed: ctx.failed,
      quotaRemaining: after.quotaRemaining,
      errorMessage,
    };

    try {
      await this.logs.complete(runId, {
        status,
        finishedAt,
        durationMs: report.durationMs,
        requestCount: report.requestCount,
        recordsFetched: report.recordsFetched,
        recordsInserted: report.recordsInserted,
        recordsUpdated: report.recordsUpdated,
        recordsFailed: report.recordsFailed,
        quotaRemaining: report.quotaRemaining,
        errorMessage,
        errorDetails:
          fatal || ctx.issues.length > 0 || ctx.skipped.length > 0
            ? {
                ...(fatal && isProviderError(fatal) ? { code: fatal.code, endpoint: fatal.endpoint, status: fatal.status } : {}),
                issues: ctx.issues,
                skipped: ctx.skipped,
              }
            : null,
        metadata: { params: spec.params ?? {}, cacheHits: report.cacheHits, ...ctx.metadata },
      });
    } catch (error) {
      this.logger.error('failed to complete sync log', { runId, error: String(error) });
    }

    return report;
  }
}
