import { FOOTBALL_SYNC_JOBS, type FootballSyncJobName, type FootballSyncService } from '@/application/ingestion/football-sync-service';
import type { SyncRunReport, SyncTriggerInfoLike } from '@/application/ingestion/sync-runner';
import type { JobLock } from '@/application/ports/prediction-jobs';
import type { PredictionJobs } from '@/application/predictions/prediction-jobs';

export const PREDICTION_JOBS = ['generate-predictions', 'reconcile-predictions'] as const;
export const ALL_JOBS = [...FOOTBALL_SYNC_JOBS, ...PREDICTION_JOBS] as const;
export type JobName = (typeof ALL_JOBS)[number];

export function isJobName(value: unknown): value is JobName {
  return typeof value === 'string' && (ALL_JOBS as readonly string[]).includes(value);
}

export type JobOutcome =
  | { readonly status: 'completed'; readonly jobName: JobName; readonly report: SyncRunReport }
  | { readonly status: 'locked'; readonly jobName: JobName };

/** Lease length; longer than any job should take, so the lock only matters for genuine overlap. */
export const JOB_LOCK_TTL_SECONDS = 15 * 60;

/**
 * Runs one job under a lock, so concurrent triggers (schedule + admin button +
 * manual retry) never overlap. The jobs themselves are idempotent, so a run
 * that failed half-way can simply be run again.
 */
export class JobRunner {
  constructor(
    private readonly deps: {
      readonly sync: FootballSyncService;
      readonly predictions: PredictionJobs;
      readonly lock: JobLock;
      readonly holder: string;
    },
  ) {}

  async run(job: JobName, trigger: SyncTriggerInfoLike, params: Readonly<Record<string, number>> = {}): Promise<JobOutcome> {
    if (!(await this.deps.lock.acquire(job, this.deps.holder, JOB_LOCK_TTL_SECONDS))) {
      return { status: 'locked', jobName: job };
    }
    try {
      const report = await this.dispatch(job, trigger, params);
      return { status: 'completed', jobName: job, report };
    } finally {
      await this.deps.lock.release(job, this.deps.holder);
    }
  }

  private dispatch(job: JobName, trigger: SyncTriggerInfoLike, params: Readonly<Record<string, number>>): Promise<SyncRunReport> {
    switch (job) {
      case 'generate-predictions':
        return this.deps.predictions.generatePredictions(trigger, params);
      case 'reconcile-predictions':
        return this.deps.predictions.reconcilePredictions(trigger, params);
      default:
        return this.deps.sync.run(job satisfies FootballSyncJobName, trigger, params);
    }
  }
}
