/**
 * Read-only access to football data for the website.
 *
 * Implementations:
 *   - SupabaseReadTables: production. Queries run with the visitor's session, so RLS decides
 *     what is visible (public visitors only ever see published fixtures/predictions).
 *   - FixtureReadTables: local development only (generated sample data).
 * View assembly (application/views) is written once against this port.
 */
import type { Outcome } from '@/domain/predictions/engine/types';

export type FixtureStatus = 'scheduled' | 'live' | 'finished' | 'postponed' | 'suspended' | 'cancelled' | 'abandoned' | 'awarded';

export interface LeagueRecord {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly shortName: string | null;
  readonly type: 'domestic_league' | 'domestic_cup' | 'continental' | 'international';
  readonly countryName: string | null;
  readonly logoUrl: string | null;
  readonly displayOrder: number;
}

export interface SeasonRecord {
  readonly id: string;
  readonly leagueId: string;
  readonly name: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly isCurrent: boolean;
}

export interface TeamRecord {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly shortName: string | null;
  readonly code: string | null;
  readonly logoUrl: string | null;
  readonly venueName: string | null;
  readonly venueCity: string | null;
}

export interface FixtureRecord {
  readonly id: string;
  readonly leagueId: string;
  readonly seasonId: string;
  readonly homeTeamId: string;
  readonly awayTeamId: string;
  readonly kickoffAt: string;
  readonly status: FixtureStatus;
  readonly round: string | null;
  readonly venueName: string | null;
  readonly venueCity: string | null;
  readonly referee: string | null;
  readonly neutralVenue: boolean;
  readonly lastSyncedAt: string | null;
  readonly detailsSyncedAt: string | null;
}

export interface ResultRecord {
  readonly fixtureId: string;
  readonly homeGoals: number;
  readonly awayGoals: number;
  readonly homeGoalsHt: number | null;
  readonly awayGoalsHt: number | null;
  readonly homeGoalsEt: number | null;
  readonly awayGoalsEt: number | null;
  readonly homePenalties: number | null;
  readonly awayPenalties: number | null;
  readonly updatedAt: string;
}

export interface TeamStatsRecord {
  readonly fixtureId: string;
  readonly teamId: string;
  readonly expectedGoals: number | null;
  readonly shots: number | null;
  readonly shotsOnTarget: number | null;
  readonly possessionPct: number | null;
  readonly corners: number | null;
}

export interface PredictionRecord {
  readonly id: string;
  readonly fixtureId: string;
  readonly modelName: string;
  readonly modelVersion: string;
  readonly expectedGoalsHome: number;
  readonly expectedGoalsAway: number;
  readonly probHome: number;
  readonly probDraw: number;
  readonly probAway: number;
  readonly scoreHome: number;
  readonly scoreAway: number;
  readonly probOver25: number | null;
  readonly probBtts: number | null;
  /** Stored explanation JSON; validated by the view layer before use. */
  readonly analysis: unknown;
  readonly generatedAt: string;
  readonly publishedAt: string | null;
}

export interface ScoreRecord {
  readonly homeGoals: number;
  readonly awayGoals: number;
  readonly probability: number;
}

export interface HistoryRecord {
  readonly predictionId: string;
  readonly fixtureId: string;
  readonly leagueId: string;
  readonly kickoffAt: string;
  readonly homeTeamId: string;
  readonly awayTeamId: string;
  readonly modelVersion: string;
  readonly probHome: number;
  readonly probDraw: number;
  readonly probAway: number;
  readonly expectedGoalsHome: number;
  readonly expectedGoalsAway: number;
  readonly predictedOutcome: Outcome;
  readonly actualOutcome: Outcome;
  readonly predictedScore: { readonly home: number; readonly away: number };
  readonly actualScore: { readonly home: number; readonly away: number };
  readonly outcomeCorrect: boolean;
  readonly exactScoreCorrect: boolean;
  readonly brier: number;
  readonly logLoss: number;
  readonly rps: number | null;
  readonly evaluatedAt: string;
}

export interface FixtureQuery {
  readonly ids?: readonly string[];
  readonly leagueIds?: readonly string[];
  readonly seasonId?: string;
  /** Fixtures where any of these teams plays. */
  readonly teamIds?: readonly string[];
  /** Head-to-head: fixtures between exactly these two teams (either venue). */
  readonly between?: readonly [string, string];
  readonly from?: string;
  readonly to?: string;
  readonly statuses?: readonly FixtureStatus[];
  readonly order: 'asc' | 'desc';
  readonly limit: number;
}

export interface SyncLogRecord {
  readonly id: string;
  readonly provider: string;
  readonly jobName: string;
  readonly status: 'running' | 'success' | 'partial' | 'failed';
  readonly triggeredBy: string;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly durationMs: number | null;
  readonly requestCount: number;
  readonly recordsFetched: number;
  readonly recordsInserted: number;
  readonly recordsUpdated: number;
  readonly recordsFailed: number;
  readonly quotaRemaining: number | null;
  readonly errorMessage: string | null;
}

export interface ReadTables {
  leagues(filter?: { readonly slug?: string; readonly ids?: readonly string[] }): Promise<LeagueRecord[]>;
  currentSeason(leagueId: string): Promise<SeasonRecord | null>;
  teams(filter: { readonly ids?: readonly string[]; readonly slug?: string }): Promise<TeamRecord[]>;
  fixtures(query: FixtureQuery): Promise<FixtureRecord[]>;
  results(fixtureIds: readonly string[]): Promise<ResultRecord[]>;
  teamStats(fixtureIds: readonly string[]): Promise<TeamStatsRecord[]>;
  /** Published predictions only. */
  publishedPredictions(fixtureIds: readonly string[]): Promise<PredictionRecord[]>;
  predictionScores(predictionId: string): Promise<ScoreRecord[]>;
  predictionHistory(query: {
    readonly leagueId?: string;
    readonly fixtureIds?: readonly string[];
    readonly outcomeCorrect?: boolean;
    readonly limit: number;
    readonly offset: number;
  }): Promise<{ rows: HistoryRecord[]; total: number }>;
}

/** Admin-only reads (RLS restricts these tables to administrators). */
export interface AdminReadTables {
  syncLogs(limit: number): Promise<SyncLogRecord[]>;
  apiRequestsToday(provider: string): Promise<number | null>;
}
