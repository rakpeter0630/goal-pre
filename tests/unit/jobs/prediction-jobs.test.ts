import { describe, expect, it, vi } from 'vitest';
import { INTERNAL_SOURCE, SyncRunner } from '@/application/ingestion/sync-runner';
import { JobRunner } from '@/application/jobs/job-runner';
import type { EvaluationRecord, FixtureToReconcile, JobLock, PredictionJobsRepository, UpcomingFixtureForPrediction } from '@/application/ports/prediction-jobs';
import type { IssuePredictionResult } from '@/application/predictions/issue-prediction';
import { decideGeneration, evaluate, PredictionJobs } from '@/application/predictions/prediction-jobs';
import type { FootballSyncService } from '@/application/ingestion/football-sync-service';
import { modelVersion, resolveConfig } from '@/domain/predictions/engine/config';
import { InMemorySyncLogRepository } from '../../support/in-memory-repositories';

const NOW = new Date('2026-11-27T12:00:00Z');
const HOUR = 3_600_000;
const VERSION = modelVersion(resolveConfig());
const at = (hoursFromNow: number) => new Date(NOW.getTime() + hoursFromNow * HOUR).toISOString();

const fixture = (kickoffInHours: number, published: UpcomingFixtureForPrediction['published'] = null): UpcomingFixtureForPrediction => ({
  fixtureId: `f${kickoffInHours}`,
  kickoffAt: at(kickoffInHours),
  published,
});

describe('decideGeneration (idempotent prediction policy)', () => {
  it('issues a first prediction for an unpredicted fixture', () => {
    expect(decideGeneration(fixture(48), VERSION, NOW, 24)).toEqual({ action: 'issue', reason: 'no_prediction' });
  });

  it('skips a fixture that already has a current prediction (running twice does nothing)', () => {
    const f = fixture(48, { predictionId: 'p', modelVersion: VERSION, generatedAt: at(-1) });
    expect(decideGeneration(f, VERSION, NOW, 24)).toEqual({ action: 'skip', reason: 'up_to_date' });
  });

  it('re-issues once inside the final window, then is up to date again', () => {
    const early = fixture(10, { predictionId: 'p', modelVersion: VERSION, generatedAt: at(-30) });
    expect(decideGeneration(early, VERSION, NOW, 24)).toEqual({ action: 'issue', reason: 'final_refresh' });
    const refreshed = fixture(10, { predictionId: 'p2', modelVersion: VERSION, generatedAt: at(0) });
    expect(decideGeneration(refreshed, VERSION, NOW, 24)).toEqual({ action: 'skip', reason: 'up_to_date' });
  });

  it('re-issues when the model version changed, and never predicts after kick-off', () => {
    expect(decideGeneration(fixture(48, { predictionId: 'p', modelVersion: '0.9.0+old', generatedAt: at(-1) }), VERSION, NOW, 24)).toEqual({ action: 'issue', reason: 'model_changed' });
    expect(decideGeneration(fixture(-1), VERSION, NOW, 24)).toEqual({ action: 'skip', reason: 'kicked_off' });
  });
});

describe('evaluate (reconciliation maths)', () => {
  const pending: FixtureToReconcile = {
    fixtureId: 'f1',
    prediction: { id: 'p1', probHome: 0.5, probDraw: 0.3, probAway: 0.2, scoreHome: 1, scoreAway: 0, expectedGoalsHome: 1.6, expectedGoalsAway: 0.9 },
    result: { homeGoals: 2, awayGoals: 1, updatedAt: at(-2) },
    actualScoreProbability: 0.0876,
    evaluatedAt: null,
  };

  it('scores a home win against a 50/30/20 forecast with the textbook values', () => {
    const row = evaluate(pending, NOW);
    expect(row).toMatchObject({ predictionId: 'p1', predictedOutcome: 'home', actualHomeGoals: 2, actualAwayGoals: 1, probActualOutcome: 0.5, probActualScore: 0.0876 });
    expect(row.brierScore).toBeCloseTo(0.38, 12);
    expect(row.logLoss).toBeCloseTo(Math.LN2, 12);
    expect(row.rankedProbabilityScore).toBeCloseTo(0.145, 12);
    expect(row.goalsAbsError).toBeCloseTo(0.4 + 0.1, 12);
  });
});

class FakeRepo implements PredictionJobsRepository {
  evaluations = new Map<string, EvaluationRecord>();
  draftsDeleted = 0;
  constructor(public upcoming: UpcomingFixtureForPrediction[] = [], public pending: FixtureToReconcile[] = []) {}
  async upcomingFixtures() {
    return this.upcoming;
  }
  async deleteStaleDrafts() {
    this.draftsDeleted++;
    return 2;
  }
  async fixturesToReconcile() {
    // Mirrors the real query: only unevaluated (or result-corrected) predictions are pending.
    return this.pending.filter((p) => !this.evaluations.has(p.prediction.id) || (p.evaluatedAt !== null && Date.parse(p.evaluatedAt) < Date.parse(p.result.updatedAt)));
  }
  async upsertEvaluations(rows: readonly EvaluationRecord[]) {
    let inserted = 0;
    let updated = 0;
    for (const r of rows) {
      if (this.evaluations.has(r.predictionId)) updated++;
      else inserted++;
      this.evaluations.set(r.predictionId, r);
    }
    return { inserted, updated };
  }
}

function jobs(repo: FakeRepo, issue: (id: string) => Promise<IssuePredictionResult>) {
  const logs = new InMemorySyncLogRepository();
  const issuer = { execute: vi.fn(({ fixtureId }: { fixtureId: string }) => issue(fixtureId)) };
  const predictionJobs = new PredictionJobs({ repository: repo, issuer, runner: new SyncRunner(logs, INTERNAL_SOURCE), clock: () => NOW });
  return { predictionJobs, issuer, logs };
}

const issued = (id: string): IssuePredictionResult => ({ status: 'issued', predictionId: `pred-${id}`, published: true, prediction: {} as never });

describe('PredictionJobs.generatePredictions', () => {
  it('issues only where the policy says so, cleans stale drafts, and logs the run', async () => {
    const repo = new FakeRepo([fixture(48), fixture(30, { predictionId: 'p', modelVersion: VERSION, generatedAt: at(-1) }), fixture(-2)]);
    const { predictionJobs, issuer, logs } = jobs(repo, async (id) => issued(id));
    const report = await predictionJobs.generatePredictions({ triggeredBy: 'cron' });

    expect(issuer.execute).toHaveBeenCalledTimes(1);
    expect(issuer.execute).toHaveBeenCalledWith({ fixtureId: 'f48', publish: true });
    expect(repo.draftsDeleted).toBe(1);
    expect(report).toMatchObject({ status: 'success', recordsInserted: 1, requestCount: 0 });
    const run = logs.only();
    expect(run.start).toMatchObject({ provider: 'goalpredict', jobName: 'generate-predictions' });
    expect(run.completion?.metadata).toMatchObject({ decisions: { no_prediction: 1, up_to_date: 1, kicked_off: 1 }, staleDraftsRemoved: 2 });
  });

  it('continues after one fixture fails and reports the run as partial (safe to retry)', async () => {
    const repo = new FakeRepo([fixture(10), fixture(20), fixture(30)]);
    const { predictionJobs, issuer } = jobs(repo, async (id) => {
      if (id === 'f20') throw new Error('database timeout');
      return issued(id);
    });
    const report = await predictionJobs.generatePredictions({ triggeredBy: 'cron' });
    expect(issuer.execute).toHaveBeenCalledTimes(3);
    expect(report).toMatchObject({ status: 'partial', recordsInserted: 2, recordsFailed: 1 });
  });

  it('counts insufficient data without failing', async () => {
    const repo = new FakeRepo([fixture(10)]);
    const { predictionJobs, logs } = jobs(repo, async () => ({ status: 'insufficient_data', reasons: [] }));
    expect((await predictionJobs.generatePredictions({ triggeredBy: 'cron' })).status).toBe('success');
    expect(logs.only().completion?.metadata).toMatchObject({ decisions: { no_prediction: 1, insufficient_data: 1 } });
  });

  it('respects the per-run cap', async () => {
    const repo = new FakeRepo([fixture(10), fixture(11), fixture(12)]);
    const { predictionJobs, issuer } = jobs(repo, async (id) => issued(id));
    await predictionJobs.generatePredictions({ triggeredBy: 'cron' }, { maxFixtures: 2 });
    expect(issuer.execute).toHaveBeenCalledTimes(2);
  });
});

describe('PredictionJobs.reconcilePredictions', () => {
  const pending = (id: string, updatedAt = at(-2)): FixtureToReconcile => ({
    fixtureId: `f-${id}`,
    prediction: { id, probHome: 0.4, probDraw: 0.3, probAway: 0.3, scoreHome: 1, scoreAway: 1, expectedGoalsHome: 1.2, expectedGoalsAway: 1.1 },
    result: { homeGoals: 1, awayGoals: 1, updatedAt },
    actualScoreProbability: 0.11,
    evaluatedAt: null,
  });

  it('evaluates once; a second run finds nothing to do (idempotent)', async () => {
    const repo = new FakeRepo([], [pending('a'), pending('b')]);
    const { predictionJobs } = jobs(repo, async (id) => issued(id));
    expect(await predictionJobs.reconcilePredictions({ triggeredBy: 'cron' })).toMatchObject({ status: 'success', recordsInserted: 2 });
    expect(await predictionJobs.reconcilePredictions({ triggeredBy: 'cron' })).toMatchObject({ status: 'success', recordsFetched: 0, recordsInserted: 0 });
    expect(repo.evaluations.get('a')).toMatchObject({ predictedOutcome: 'home', actualHomeGoals: 1, probActualOutcome: 0.3 });
  });

  it('re-evaluates (update, not duplicate) when a result is corrected later', async () => {
    const repo = new FakeRepo([], [pending('a')]);
    const { predictionJobs } = jobs(repo, async (id) => issued(id));
    await predictionJobs.reconcilePredictions({ triggeredBy: 'cron' });
    repo.pending = [{ ...pending('a', at(0)), result: { homeGoals: 2, awayGoals: 1, updatedAt: at(0) }, evaluatedAt: at(-1) }];
    expect(await predictionJobs.reconcilePredictions({ triggeredBy: 'cron' })).toMatchObject({ recordsInserted: 0, recordsUpdated: 1 });
    expect(repo.evaluations.size).toBe(1);
    expect(repo.evaluations.get('a')?.actualHomeGoals).toBe(2);
  });
});

describe('JobRunner', () => {
  const sync = { run: vi.fn(async () => ({ status: 'success' })) } as unknown as FootballSyncService;
  const lockWith = (acquired: boolean): JobLock & { released: string[] } => {
    const released: string[] = [];
    return { released, acquire: vi.fn(async () => acquired), release: vi.fn(async (job: string) => void released.push(job)) };
  };

  it('skips without running when another run holds the lock', async () => {
    const lock = lockWith(false);
    const predictions = { generatePredictions: vi.fn(), reconcilePredictions: vi.fn() } as unknown as PredictionJobs;
    const outcome = await new JobRunner({ sync, predictions, lock, holder: 'h' }).run('generate-predictions', { triggeredBy: 'cron' });
    expect(outcome).toEqual({ status: 'locked', jobName: 'generate-predictions' });
    expect(predictions.generatePredictions).not.toHaveBeenCalled();
  });

  it('always releases the lock, even when the job throws', async () => {
    const lock = lockWith(true);
    const predictions = { reconcilePredictions: vi.fn(async () => { throw new Error('boom'); }) } as unknown as PredictionJobs;
    await expect(new JobRunner({ sync, predictions, lock, holder: 'h' }).run('reconcile-predictions', { triggeredBy: 'cron' })).rejects.toThrow('boom');
    expect(lock.released).toEqual(['reconcile-predictions']);
  });

  it('routes provider jobs to the sync service', async () => {
    const lock = lockWith(true);
    const predictions = {} as PredictionJobs;
    const outcome = await new JobRunner({ sync, predictions, lock, holder: 'h' }).run('sync-fixtures', { triggeredBy: 'admin', triggeredByUserId: 'u1' });
    expect(outcome.status).toBe('completed');
    expect(sync.run).toHaveBeenCalledWith('sync-fixtures', { triggeredBy: 'admin', triggeredByUserId: 'u1' }, {});
  });
});
