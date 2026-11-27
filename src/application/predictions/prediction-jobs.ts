/**
 * Internal background jobs:
 *   generate-predictions   statistical predictions for fixtures before kick-off
 *   reconcile-predictions  evaluate published predictions against final results
 *
 * Both are idempotent. Whether there is work to do is decided from stored
 * state, so running a job twice (or retrying a failed run) never duplicates
 * anything. Publishing supersedes rather than overwrites, so prediction
 * history is always kept.
 */
import type { SyncRunReport, SyncRunner, SyncTriggerInfoLike } from '@/application/ingestion/sync-runner';
import type { FixtureToReconcile, PredictionJobsRepository, UpcomingFixtureForPrediction } from '@/application/ports/prediction-jobs';
import { MODEL_NAME, modelVersion, resolveConfig, type EngineConfig } from '@/domain/predictions/engine/config';
import { brierScore, logLoss, outcomeOf, predictedOutcome, rankedProbabilityScore } from '@/domain/predictions/evaluation/metrics';
import type { IssuePrediction } from './issue-prediction';

const HOUR = 3_600_000;

export interface GeneratePredictionsParams {
  /** Predict fixtures kicking off within this many hours. */
  readonly horizonHours?: number;
  /** Re-issue once inside this many hours before kick-off if the last prediction is older (final pre-match update). */
  readonly finalRefreshHours?: number;
  /** Safety cap per run. */
  readonly maxFixtures?: number;
}

export type GenerationDecision =
  | { readonly action: 'issue'; readonly reason: 'no_prediction' | 'model_changed' | 'final_refresh' }
  | { readonly action: 'skip'; readonly reason: 'up_to_date' | 'kicked_off' };

/** Pure decision rule, unit-tested separately. */
export function decideGeneration(
  fixture: UpcomingFixtureForPrediction,
  currentModelVersion: string,
  now: Date,
  finalRefreshHours: number,
): GenerationDecision {
  const kickoff = Date.parse(fixture.kickoffAt);
  if (kickoff <= now.getTime()) return { action: 'skip', reason: 'kicked_off' };
  if (!fixture.published) return { action: 'issue', reason: 'no_prediction' };
  if (fixture.published.modelVersion !== currentModelVersion) return { action: 'issue', reason: 'model_changed' };

  const refreshFrom = kickoff - finalRefreshHours * HOUR;
  const generated = Date.parse(fixture.published.generatedAt);
  if (now.getTime() >= refreshFrom && generated < refreshFrom) return { action: 'issue', reason: 'final_refresh' };
  return { action: 'skip', reason: 'up_to_date' };
}

export function evaluate(f: FixtureToReconcile, now: Date) {
  const probabilities = { home: f.prediction.probHome, draw: f.prediction.probDraw, away: f.prediction.probAway };
  const actual = outcomeOf(f.result.homeGoals, f.result.awayGoals);
  return {
    predictionId: f.prediction.id,
    fixtureId: f.fixtureId,
    predictedOutcome: predictedOutcome(probabilities),
    predictedHomeGoals: f.prediction.scoreHome,
    predictedAwayGoals: f.prediction.scoreAway,
    actualHomeGoals: f.result.homeGoals,
    actualAwayGoals: f.result.awayGoals,
    probActualOutcome: probabilities[actual],
    probActualScore: f.actualScoreProbability,
    brierScore: brierScore(probabilities, actual),
    logLoss: logLoss(probabilities, actual),
    rankedProbabilityScore: rankedProbabilityScore(probabilities, actual),
    goalsAbsError: Math.abs(f.prediction.expectedGoalsHome - f.result.homeGoals) + Math.abs(f.prediction.expectedGoalsAway - f.result.awayGoals),
    evaluatedAt: now.toISOString(),
  };
}

export class PredictionJobs {
  private readonly config: EngineConfig;

  constructor(
    private readonly deps: {
      readonly repository: PredictionJobsRepository;
      readonly issuer: Pick<IssuePrediction, 'execute'>;
      readonly runner: SyncRunner;
      readonly clock?: () => Date;
      readonly config?: Partial<EngineConfig>;
    },
  ) {
    this.config = resolveConfig(deps.config);
  }

  private now(): Date {
    return this.deps.clock?.() ?? new Date();
  }

  generatePredictions(trigger: SyncTriggerInfoLike, params: GeneratePredictionsParams = {}): Promise<SyncRunReport> {
    const horizonHours = params.horizonHours ?? 72;
    const finalRefreshHours = params.finalRefreshHours ?? 24;
    const maxFixtures = params.maxFixtures ?? 60;
    const version = modelVersion(this.config);

    return this.deps.runner.run(
      { jobName: 'generate-predictions', ...trigger, params: { horizonHours, finalRefreshHours, maxFixtures, modelVersion: version } },
      async (ctx) => {
        const now = this.now();
        ctx.metadata['staleDraftsRemoved'] = await this.deps.repository.deleteStaleDrafts(new Date(now.getTime() - HOUR).toISOString());

        const fixtures = await this.deps.repository.upcomingFixtures({
          from: now.toISOString(),
          to: new Date(now.getTime() + horizonHours * HOUR).toISOString(),
          modelName: MODEL_NAME,
        });
        ctx.recordFetched(fixtures.length);

        const counts: Record<string, number> = {};
        let attempted = 0;
        for (const fixture of fixtures) {
          const decision = decideGeneration(fixture, version, now, finalRefreshHours);
          counts[decision.reason] = (counts[decision.reason] ?? 0) + 1;
          if (decision.action === 'skip') continue;
          if (attempted >= maxFixtures) {
            counts['deferred_cap'] = (counts['deferred_cap'] ?? 0) + 1;
            continue;
          }
          attempted++;
          try {
            const result = await this.deps.issuer.execute({ fixtureId: fixture.fixtureId, publish: true });
            if (result.status === 'issued') {
              if (fixture.published) ctx.recordUpsert({ inserted: 0, updated: 1 });
              else ctx.recordUpsert({ inserted: 1, updated: 0 });
            } else if (result.status === 'insufficient_data') {
              counts['insufficient_data'] = (counts['insufficient_data'] ?? 0) + 1;
            } else {
              counts[`rejected_${result.reason}`] = (counts[`rejected_${result.reason}`] ?? 0) + 1;
            }
          } catch (error) {
            ctx.recordIssue(`fixture ${fixture.fixtureId}`, error);
          }
        }
        ctx.metadata['decisions'] = counts;
      },
    );
  }

  reconcilePredictions(trigger: SyncTriggerInfoLike, params: { readonly lookbackDays?: number; readonly limit?: number } = {}): Promise<SyncRunReport> {
    const lookbackDays = params.lookbackDays ?? 30;
    const limit = params.limit ?? 500;
    return this.deps.runner.run({ jobName: 'reconcile-predictions', ...trigger, params: { lookbackDays, limit } }, async (ctx) => {
      const now = this.now();
      const pending = await this.deps.repository.fixturesToReconcile({ since: new Date(now.getTime() - lookbackDays * 24 * HOUR).toISOString(), limit });
      ctx.recordFetched(pending.length);
      if (pending.length === 0) return;

      const rows = [];
      for (const f of pending) {
        try {
          rows.push(evaluate(f, now));
        } catch (error) {
          ctx.recordIssue(`fixture ${f.fixtureId}`, error);
        }
      }
      ctx.recordUpsert(await this.deps.repository.upsertEvaluations(rows));
      ctx.metadata['reEvaluated'] = pending.filter((p) => p.evaluatedAt !== null).length;
    });
  }
}
