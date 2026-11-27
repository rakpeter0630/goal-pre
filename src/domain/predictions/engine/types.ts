/**
 * Inputs and outputs of the prediction engine. Pure data: no I/O, no clock.
 */

/** A completed match used as evidence. Goals are regulation-time (90') goals. */
export interface HistoricalMatch {
  readonly fixtureId: string;
  readonly kickoffAt: string;
  readonly homeTeamId: string;
  readonly awayTeamId: string;
  readonly homeGoals: number;
  readonly awayGoals: number;
  /** Shot-based expected goals when the provider supplied them; never estimated. */
  readonly homeXg: number | null;
  readonly awayXg: number | null;
  readonly neutralVenue?: boolean;
}

export interface FixtureToPredict {
  readonly fixtureId: string;
  readonly kickoffAt: string;
  readonly homeTeamId: string;
  readonly awayTeamId: string;
  readonly neutralVenue: boolean;
}

export type Outcome = 'home' | 'draw' | 'away';

export interface OutcomeProbabilities {
  readonly home: number;
  readonly draw: number;
  readonly away: number;
}

export interface Scoreline {
  readonly home: number;
  readonly away: number;
  readonly probability: number;
}

export interface OverUnderLine {
  readonly line: number;
  readonly over: number;
  readonly under: number;
}

// ---------------------------------------------------------------------------
// Analysis / explanation
// ---------------------------------------------------------------------------

export interface TeamFormSummary {
  /** Matches found in the form window (≤ window size). */
  readonly matches: number;
  readonly windowSize: number;
  /** Most recent first, e.g. `WWDLW`. */
  readonly sequence: string;
  readonly points: number;
  readonly pointsPerGame: number | null;
  readonly goalsForPerGame: number | null;
  readonly goalsAgainstPerGame: number | null;
  /** Averages over the recent matches that had xG; null when none did. */
  readonly xgForPerGame: number | null;
  readonly xgAgainstPerGame: number | null;
  readonly xgMatches: number;
  /** Recent goal signal ÷ model expectation, before shrinkage (null if not enough matches). */
  readonly attackPerformanceRatio: number | null;
  readonly defencePerformanceRatio: number | null;
  /** Multipliers applied to expected goals (1 when the sample is too small). */
  readonly attackFactor: number;
  readonly defenceFactor: number;
  readonly sufficient: boolean;
}

export interface TeamStrengthSummary {
  /** Attack/defence relative to league average (1 = average; defence > 1 = concedes more). */
  readonly attack: number;
  readonly defence: number;
  readonly homeAttack: number;
  readonly homeDefence: number;
  readonly awayAttack: number;
  readonly awayDefence: number;
  /** Raw goals-per-game ratios before opponent adjustment, for comparison. */
  readonly rawAttack: number | null;
  readonly rawDefence: number | null;
  readonly matches: number;
  readonly homeMatches: number;
  readonly awayMatches: number;
  /** Sum of time-decay weights: how much evidence the estimate rests on. */
  readonly effectiveMatches: number;
  readonly usedVenueSpecific: { readonly home: boolean; readonly away: boolean };
}

export interface TeamAnalysis {
  readonly teamId: string;
  readonly strength: TeamStrengthSummary;
  readonly form: TeamFormSummary;
}

export interface LeagueBaseline {
  readonly matches: number;
  readonly avgHomeGoals: number;
  readonly avgAwayGoals: number;
  /** avgHomeGoals ÷ avgAwayGoals. */
  readonly homeAdvantageRatio: number;
  /** Share of matches whose goal signal included provider xG. */
  readonly xgCoverage: number;
}

export type FactorKey =
  | 'league_baseline'
  | 'home_advantage'
  | 'attack_strength'
  | 'opponent_defence'
  | 'recent_attack_form'
  | 'opponent_defence_form';

/** One multiplicative contribution to a team's expected goals. */
export interface PredictionFactor {
  readonly key: FactorKey;
  readonly side: 'home' | 'away';
  readonly multiplier: number;
  /** Natural log of the multiplier; contributions sum to ln(expected goals). */
  readonly logContribution: number;
  readonly description: string;
}

export interface PredictionExplanation {
  readonly league: LeagueBaseline;
  readonly home: TeamAnalysis;
  readonly away: TeamAnalysis;
  readonly factors: readonly PredictionFactor[];
  readonly warnings: readonly string[];
  readonly summary: readonly string[];
}

export interface PredictionDiagnostics {
  readonly historyMatches: number;
  readonly fitIterations: number;
  readonly fitConverged: boolean;
  /** Probability mass beyond maxGoals that was renormalised away. */
  readonly truncatedMass: number;
  readonly lambdaClamped: boolean;
}

export interface MatchPrediction {
  readonly modelName: string;
  readonly modelVersion: string;
  readonly fixture: FixtureToPredict;
  /** Point in time the prediction was computed for (only data before it was used). */
  readonly asOf: string;
  readonly expectedGoals: { readonly home: number; readonly away: number };
  readonly probabilities: OutcomeProbabilities;
  /** matrix[h][a] = P(home scores h, away scores a); sums to 1. */
  readonly scoreMatrix: readonly (readonly number[])[];
  readonly topScores: readonly Scoreline[];
  readonly mostLikelyScore: Scoreline;
  readonly overUnder: readonly OverUnderLine[];
  readonly overUnder25: OverUnderLine;
  readonly btts: { readonly yes: number; readonly no: number };
  readonly explanation: PredictionExplanation;
  readonly diagnostics: PredictionDiagnostics;
}

export type InsufficientDataCode =
  | 'league_sample_too_small'
  | 'home_team_sample_too_small'
  | 'away_team_sample_too_small'
  | 'same_team'
  | 'invalid_history';

export interface InsufficientDataReason {
  readonly code: InsufficientDataCode;
  readonly message: string;
  readonly required?: number;
  readonly actual?: number;
}

export type PredictionResult =
  | { readonly ok: true; readonly prediction: MatchPrediction }
  | { readonly ok: false; readonly reasons: readonly InsufficientDataReason[] };
