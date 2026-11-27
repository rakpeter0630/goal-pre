/**
 * Provider-neutral football models.
 *
 * Every external provider is normalised into these shapes before anything else
 * in the system sees the data. A value the provider did not supply is `null`.
 * It is never defaulted to 0 or estimated.
 */

/** External data providers. Add new members as adapters are implemented. */
export type ProviderId = 'api-football' | 'football-data';

/** Provider the seeded leagues are mapped to (see migration 20261127000011). Admin views report its usage. */
export const PRIMARY_PROVIDER: ProviderId = 'football-data';

/** Mirrors the `fixture_status` enum in the database. */
export type FixtureStatus =
  | 'scheduled'
  | 'live'
  | 'finished'
  | 'postponed'
  | 'suspended'
  | 'cancelled'
  | 'abandoned'
  | 'awarded';

/** ISO-8601 calendar date, e.g. `2026-08-15`. */
export type IsoDate = string;
/** ISO-8601 UTC timestamp, e.g. `2026-08-15T14:00:00.000Z`. */
export type IsoDateTime = string;

export interface TeamRef {
  readonly externalId: string;
  readonly name: string;
  readonly logoUrl: string | null;
}

export interface SeasonRef {
  readonly leagueExternalId: string;
  /** Provider season key, e.g. 2026 for the 2026/27 season. */
  readonly year: number;
}

export interface DateRange {
  readonly from: IsoDate;
  readonly to: IsoDate;
}

// ---------------------------------------------------------------------------
// Leagues & seasons
// ---------------------------------------------------------------------------

/** What the provider says it has for a league-season. `null` = not stated. */
export interface SeasonCoverage {
  readonly fixtureEvents: boolean | null;
  readonly lineups: boolean | null;
  readonly fixtureStatistics: boolean | null;
  readonly playerStatistics: boolean | null;
  readonly standings: boolean | null;
  readonly injuries: boolean | null;
}

export interface ProviderSeason {
  readonly leagueExternalId: string;
  readonly year: number;
  /** Display label: `2026/27` for split-year seasons, `2026` for calendar-year ones. */
  readonly label: string;
  readonly startDate: IsoDate;
  readonly endDate: IsoDate;
  readonly isCurrent: boolean;
  readonly coverage: SeasonCoverage;
}

export interface ProviderLeague {
  readonly externalId: string;
  readonly name: string;
  /** The provider's own classification; mapping to our league_type is an admin decision. */
  readonly providerType: 'league' | 'cup' | 'unknown';
  readonly countryName: string | null;
  /** As supplied by the provider (may be a sub-national code such as `GB-ENG`). */
  readonly countryCode: string | null;
  readonly logoUrl: string | null;
  readonly seasons: readonly ProviderSeason[];
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

export interface ProviderVenue {
  readonly externalId: string | null;
  readonly name: string | null;
  readonly city: string | null;
  readonly capacity: number | null;
}

export interface ProviderTeam extends TeamRef {
  readonly code: string | null;
  readonly countryName: string | null;
  readonly founded: number | null;
  readonly isNationalTeam: boolean | null;
  readonly venue: ProviderVenue | null;
}

// ---------------------------------------------------------------------------
// Fixtures & results
// ---------------------------------------------------------------------------

export interface ScorePair {
  readonly home: number;
  readonly away: number;
}

export interface MatchResult {
  /** Score after regulation time (90' + stoppage). Predictions are evaluated against this. */
  readonly regulationTime: ScorePair;
  readonly halfTime: ScorePair | null;
  /** Cumulative score after extra time, when extra time was played. */
  readonly afterExtraTime: ScorePair | null;
  readonly penalties: ScorePair | null;
}

export interface ProviderFixture {
  readonly externalId: string;
  readonly leagueExternalId: string;
  readonly seasonYear: number;
  readonly round: string | null;
  readonly matchday: number | null;
  readonly kickoffAt: IsoDateTime;
  readonly status: FixtureStatus;
  /** Raw provider status code, kept for diagnostics (e.g. `AET`, `PST`). */
  readonly providerStatusCode: string;
  readonly elapsedMinutes: number | null;
  readonly venueName: string | null;
  readonly venueCity: string | null;
  readonly referee: string | null;
  readonly homeTeam: TeamRef;
  readonly awayTeam: TeamRef;
  /** Present only once the match is finished (or awarded) and the provider supplies a score. */
  readonly result: MatchResult | null;
}

// ---------------------------------------------------------------------------
// Match statistics & lineups
// ---------------------------------------------------------------------------

export interface TeamMatchStatistics {
  readonly fixtureExternalId: string;
  readonly teamExternalId: string;
  readonly expectedGoals: number | null;
  readonly shots: number | null;
  readonly shotsOnTarget: number | null;
  readonly shotsOffTarget: number | null;
  readonly blockedShots: number | null;
  readonly possessionPct: number | null;
  readonly passes: number | null;
  readonly accuratePasses: number | null;
  readonly passAccuracyPct: number | null;
  readonly corners: number | null;
  readonly fouls: number | null;
  readonly offsides: number | null;
  readonly yellowCards: number | null;
  readonly redCards: number | null;
  readonly saves: number | null;
}

export interface LineupPlayer {
  readonly externalId: string | null;
  readonly name: string;
  readonly shirtNumber: number | null;
  /** Provider position code: G, D, M, F. */
  readonly position: string | null;
  /** Formation grid cell, e.g. `2:3`. */
  readonly grid: string | null;
}

export interface FixtureLineup {
  readonly fixtureExternalId: string;
  readonly team: TeamRef;
  readonly formation: string | null;
  readonly coachName: string | null;
  readonly startingXI: readonly LineupPlayer[];
  readonly substitutes: readonly LineupPlayer[];
}

export interface FixtureDetails {
  readonly fixture: ProviderFixture;
  /** Empty when the provider has no statistics for this match. */
  readonly statistics: readonly TeamMatchStatistics[];
  /** Empty when lineups are not (yet) published. */
  readonly lineups: readonly FixtureLineup[];
}

// ---------------------------------------------------------------------------
// Standings & injuries
// ---------------------------------------------------------------------------

export interface StandingRecord {
  readonly played: number | null;
  readonly won: number | null;
  readonly drawn: number | null;
  readonly lost: number | null;
  readonly goalsFor: number | null;
  readonly goalsAgainst: number | null;
}

export interface ProviderStanding {
  readonly leagueExternalId: string;
  readonly seasonYear: number;
  /** Group / table name for multi-table competitions; null for a single table. */
  readonly group: string | null;
  readonly rank: number;
  readonly team: TeamRef;
  readonly points: number | null;
  readonly goalDifference: number | null;
  /** Most recent results, e.g. `WWDLW`. */
  readonly form: string | null;
  readonly description: string | null;
  readonly overall: StandingRecord;
  readonly home: StandingRecord | null;
  readonly away: StandingRecord | null;
  readonly updatedAt: IsoDateTime | null;
}

export interface ProviderInjury {
  readonly playerExternalId: string | null;
  readonly playerName: string;
  readonly team: TeamRef;
  readonly fixtureExternalId: string | null;
  /** e.g. `Missing Fixture`, `Questionable`. */
  readonly type: string | null;
  readonly reason: string | null;
  readonly date: IsoDateTime | null;
}
