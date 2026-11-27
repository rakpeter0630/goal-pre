/** View models consumed by the UI. Plain, serialisable data. */
import type { Outcome } from '@/domain/predictions/engine/types';
import type { CalibrationBucket } from '@/domain/predictions/evaluation/metrics';
import type { FixtureStatus, HistoryRecord, ResultRecord, SyncLogRecord, TeamStatsRecord } from '@/application/ports/read-tables';
import type { AnalysisView } from './analysis';

export type FormLetter = 'W' | 'D' | 'L';

export interface LeagueView {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly shortName: string | null;
  readonly countryName: string | null;
  readonly logoUrl: string | null;
}

export interface TeamView {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly shortName: string | null;
  readonly logoUrl: string | null;
}

export interface PredictionView {
  readonly id: string;
  readonly modelVersion: string;
  readonly generatedAt: string;
  readonly publishedAt: string | null;
  readonly expectedGoals: { readonly home: number; readonly away: number };
  readonly probabilities: { readonly home: number; readonly draw: number; readonly away: number };
  readonly score: { readonly home: number; readonly away: number };
  readonly over25: number | null;
  readonly btts: number | null;
  readonly favourite: { readonly outcome: Outcome; readonly probability: number };
}

export interface FixtureView {
  readonly id: string;
  readonly kickoffAt: string;
  readonly status: FixtureStatus;
  readonly round: string | null;
  readonly league: LeagueView;
  readonly home: TeamView;
  readonly away: TeamView;
  readonly result: { readonly home: number; readonly away: number } | null;
  readonly prediction: PredictionView | null;
  /** Most recent first; empty when no finished matches are known. */
  readonly form: { readonly home: readonly FormLetter[]; readonly away: readonly FormLetter[] };
}

export interface FormEntry {
  readonly fixtureId: string;
  readonly kickoffAt: string;
  readonly opponent: TeamView;
  readonly venue: 'H' | 'A' | 'N';
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly result: FormLetter;
  readonly xgFor: number | null;
  readonly xgAgainst: number | null;
}

export interface TeamRecordSummary {
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly goalsForPerGame: number | null;
  readonly goalsAgainstPerGame: number | null;
  readonly pointsPerGame: number | null;
  readonly cleanSheetRate: number | null;
  readonly bttsRate: number | null;
  /** Averages over matches that have provider xG only; null when none do. */
  readonly xgForPerGame: number | null;
  readonly xgAgainstPerGame: number | null;
  readonly xgMatches: number;
}

export interface HeadToHead {
  readonly matches: readonly {
    readonly fixtureId: string;
    readonly kickoffAt: string;
    readonly home: TeamView;
    readonly away: TeamView;
    readonly homeGoals: number;
    readonly awayGoals: number;
  }[];
  /** From the perspective of the current fixture's home team. */
  readonly summary: { readonly played: number; readonly homeTeamWins: number; readonly draws: number; readonly awayTeamWins: number; readonly homeTeamGoals: number; readonly awayTeamGoals: number };
}

export interface FreshnessView {
  readonly fixtureSyncedAt: string | null;
  readonly detailsSyncedAt: string | null;
  readonly predictionGeneratedAt: string | null;
  readonly predictionPublishedAt: string | null;
  readonly resultUpdatedAt: string | null;
}

export interface MatchDetailView {
  readonly fixture: FixtureView;
  readonly venueName: string | null;
  readonly venueCity: string | null;
  readonly referee: string | null;
  readonly neutralVenue: boolean;
  readonly resultDetail: ResultRecord | null;
  readonly matchStats: { readonly home: TeamStatsRecord | null; readonly away: TeamStatsRecord | null };
  readonly prediction: {
    readonly topScores: readonly { readonly home: number; readonly away: number; readonly probability: number }[];
    /** grid[h][a] for 0..gridSize-1; null where the scoreline was not stored. */
    readonly grid: readonly (readonly (number | null)[])[];
    readonly analysis: AnalysisView | null;
  } | null;
  readonly form: { readonly home: readonly FormEntry[]; readonly away: readonly FormEntry[] };
  readonly comparison: { readonly home: TeamRecordSummary; readonly away: TeamRecordSummary; readonly sampleSize: number };
  readonly headToHead: HeadToHead;
  readonly evaluation: HistoryRecord | null;
  readonly freshness: FreshnessView;
}

export interface StandingRow {
  readonly position: number;
  readonly team: TeamView;
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly goalDifference: number;
  readonly points: number;
  readonly form: readonly FormLetter[];
}

export interface AccuracyTotals {
  readonly evaluated: number;
  readonly outcomeAccuracy: number | null;
  readonly exactScoreAccuracy: number | null;
  readonly brier: number | null;
  readonly logLoss: number | null;
  readonly rps: number | null;
}

export interface AccuracyView {
  readonly totals: AccuracyTotals;
  readonly byLeague: readonly (AccuracyTotals & { readonly league: LeagueView })[];
  readonly byModelVersion: readonly (AccuracyTotals & { readonly modelVersion: string })[];
  readonly trend: readonly { readonly weekStart: string; readonly evaluated: number; readonly outcomeAccuracy: number; readonly brier: number }[];
  readonly calibration: readonly CalibrationBucket[];
  readonly truncated: boolean;
}

export interface LeaguePageView {
  readonly league: LeagueView;
  readonly season: { readonly id: string; readonly name: string } | null;
  readonly standings: readonly StandingRow[];
  readonly upcoming: readonly FixtureView[];
  readonly recent: readonly FixtureView[];
  readonly accuracy: AccuracyTotals;
}

export interface TeamPageView {
  readonly team: TeamView & { readonly venueName: string | null; readonly venueCity: string | null };
  readonly leagues: readonly LeagueView[];
  readonly recent: readonly FormEntry[];
  readonly upcoming: readonly FixtureView[];
  readonly overall: TeamRecordSummary;
  readonly home: TeamRecordSummary;
  readonly away: TeamRecordSummary;
}

export interface HistoryRowView extends HistoryRecord {
  readonly league: LeagueView;
  readonly home: TeamView;
  readonly away: TeamView;
}

export interface HistoryPageView {
  readonly rows: readonly HistoryRowView[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface AdminDashboardView {
  readonly syncLogs: readonly SyncLogRecord[];
  readonly apiRequestsToday: number | null;
  readonly dailyLimit: number;
  readonly upcomingFixtures: number;
  readonly upcomingWithPrediction: number;
  readonly missingPredictions: readonly FixtureView[];
  readonly lastSuccessByJob: Readonly<Record<string, string | null>>;
}
