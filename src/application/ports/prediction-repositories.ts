import type { HistoricalMatch } from '@/domain/predictions/engine/types';
import type { PredictionDraftRecord } from '@/application/predictions/prediction-record';

export interface FixtureForPrediction {
  readonly id: string;
  readonly leagueId: string;
  readonly kickoffAt: string;
  readonly homeTeamId: string;
  readonly awayTeamId: string;
  readonly neutralVenue: boolean;
  readonly status: string;
}

/** Read side: what the engine needs to know. */
export interface MatchHistoryRepository {
  getFixture(fixtureId: string): Promise<FixtureForPrediction | null>;
  /** Finished matches of a league with a recorded result, kickoff in [since, before). */
  getCompletedMatches(query: { readonly leagueId: string; readonly since: string; readonly before: string }): Promise<readonly HistoricalMatch[]>;
}

/**
 * Write side. There is deliberately no update method: a prediction is created
 * as a draft with its scorelines, then published. After that the database
 * makes it immutable.
 */
export interface PredictionRepository {
  createDraft(draft: PredictionDraftRecord, createdBy: string | null): Promise<string>;
  publish(predictionId: string): Promise<void>;
}
