import type {
  DateRange,
  FixtureDetails,
  FixtureLineup,
  ProviderFixture,
  ProviderId,
  ProviderInjury,
  ProviderLeague,
  ProviderStanding,
  ProviderTeam,
  SeasonRef,
  TeamMatchStatistics,
} from '@/domain/football/models';

/**
 * How much of the daily request budget a call may draw on.
 * `critical` may use the whole budget, while `normal` and `low` stop earlier so
 * that result syncing is never starved by less important work.
 */
export type RequestPriority = 'critical' | 'normal' | 'low';

export interface RequestOptions {
  readonly priority?: RequestPriority;
  /** Bypass the response cache (still counts against the request budget). */
  readonly forceRefresh?: boolean;
}

/** A record the provider returned that could not be normalised. */
export interface SkippedRecord {
  readonly externalId: string | null;
  readonly reason: string;
}

export interface ProviderBatch<T> {
  readonly items: readonly T[];
  readonly skipped: readonly SkippedRecord[];
}

/** Result for data that only some plans or competitions provide. */
export type Availability<T> =
  | { readonly available: true; readonly data: T }
  | { readonly available: false; readonly reason: 'plan_restricted' | 'not_covered'; readonly message: string };

export type FixtureStatusFilter = 'all' | 'upcoming' | 'completed';

export interface FixtureQuery extends SeasonRef, DateRange {
  readonly status?: FixtureStatusFilter;
}

export type InjuryQuery = { readonly fixtureExternalId: string } | SeasonRef;

export interface ProviderMetricsSnapshot {
  /** Requests actually sent to the provider (cache hits excluded, retries included). */
  readonly requests: number;
  readonly cacheHits: number;
  /** Daily requests remaining as last reported by the provider, if known. */
  readonly quotaRemaining: number | null;
}

/**
 * Port for any external football data source.
 * Implementations live in `src/infrastructure/providers/*` and must only be
 * used on the server.
 */
export interface FootballDataProvider {
  readonly id: ProviderId;

  /** Leagues with their seasons and per-season coverage. */
  getLeagues(query: { readonly externalIds?: readonly string[] }, options?: RequestOptions): Promise<ProviderBatch<ProviderLeague>>;

  getTeams(season: SeasonRef, options?: RequestOptions): Promise<ProviderBatch<ProviderTeam>>;

  /** Fixtures in a date range, optionally filtered by status. One provider request. */
  getFixtures(query: FixtureQuery, options?: RequestOptions): Promise<ProviderBatch<ProviderFixture>>;
  getUpcomingFixtures(season: SeasonRef, range: DateRange, options?: RequestOptions): Promise<ProviderBatch<ProviderFixture>>;
  getCompletedFixtures(season: SeasonRef, range: DateRange, options?: RequestOptions): Promise<ProviderBatch<ProviderFixture>>;

  /** Fixture + team statistics + lineups for the given fixtures (batched by the provider). */
  getFixtureDetails(fixtureExternalIds: readonly string[], options?: RequestOptions): Promise<ProviderBatch<FixtureDetails>>;
  getMatchStatistics(fixtureExternalId: string, options?: RequestOptions): Promise<Availability<readonly TeamMatchStatistics[]>>;

  getStandings(season: SeasonRef, options?: RequestOptions): Promise<Availability<ProviderBatch<ProviderStanding>>>;
  getInjuries(query: InjuryQuery, options?: RequestOptions): Promise<Availability<ProviderBatch<ProviderInjury>>>;
  getLineups(fixtureExternalId: string, options?: RequestOptions): Promise<Availability<readonly FixtureLineup[]>>;

  /** Cumulative counters for this provider instance (used for sync logs). */
  metrics(): ProviderMetricsSnapshot;
}
