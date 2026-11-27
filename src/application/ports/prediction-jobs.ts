import type { Outcome } from '@/domain/predictions/engine/types';

export interface UpcomingFixtureForPrediction {
  readonly fixtureId: string;
  readonly kickoffAt: string;
  /** The currently published prediction for this fixture and model, if any. */
  readonly published: { readonly predictionId: string; readonly modelVersion: string; readonly generatedAt: string } | null;
}

export interface FixtureToReconcile {
  readonly fixtureId: string;
  readonly prediction: {
    readonly id: string;
    readonly probHome: number;
    readonly probDraw: number;
    readonly probAway: number;
    readonly scoreHome: number;
    readonly scoreAway: number;
    readonly expectedGoalsHome: number;
    readonly expectedGoalsAway: number;
  };
  readonly result: { readonly homeGoals: number; readonly awayGoals: number; readonly updatedAt: string };
  /** Probability the prediction gave to the actual exact score (0 if that scoreline was not stored). */
  readonly actualScoreProbability: number;
  /** Set when an evaluation exists already (re-evaluated only if the result changed since). */
  readonly evaluatedAt: string | null;
}

export interface EvaluationRecord {
  readonly predictionId: string;
  readonly fixtureId: string;
  readonly predictedOutcome: Outcome;
  readonly predictedHomeGoals: number;
  readonly predictedAwayGoals: number;
  readonly actualHomeGoals: number;
  readonly actualAwayGoals: number;
  readonly probActualOutcome: number;
  readonly probActualScore: number;
  readonly brierScore: number;
  readonly logLoss: number;
  readonly rankedProbabilityScore: number;
  readonly goalsAbsError: number;
  readonly evaluatedAt: string;
}

export interface PredictionJobsRepository {
  /** Scheduled fixtures kicking off in [from, to), with their published prediction for `modelName`. */
  upcomingFixtures(query: { readonly from: string; readonly to: string; readonly modelName: string }): Promise<readonly UpcomingFixtureForPrediction[]>;
  /** Removes drafts left behind by interrupted runs (drafts are never public and may be deleted). */
  deleteStaleDrafts(olderThan: string): Promise<number>;
  /** Finished fixtures since `since` with a final result and a published prediction that is unevaluated or evaluated before the latest result change. */
  fixturesToReconcile(query: { readonly since: string; readonly limit: number }): Promise<readonly FixtureToReconcile[]>;
  /** Insert or replace evaluations, keyed by prediction id. */
  upsertEvaluations(rows: readonly EvaluationRecord[]): Promise<{ inserted: number; updated: number }>;
}

export interface JobLock {
  acquire(jobName: string, holder: string, ttlSeconds: number): Promise<boolean>;
  release(jobName: string, holder: string): Promise<void>;
}
