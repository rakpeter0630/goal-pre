import { isProviderError } from '@/application/errors/provider-error';
import type {
  Availability,
  FixtureQuery,
  FootballDataProvider,
  InjuryQuery,
  ProviderBatch,
  ProviderMetricsSnapshot,
  RequestOptions,
  RequestPriority,
} from '@/application/ports/football-data-provider';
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
import type { ApiFootballClient, ApiFootballEndpoint, QueryParams } from './client';
import {
  COMPLETED_STATUS_CODES,
  UPCOMING_STATUS_CODES,
  normalizeBatch,
  normalizeFixture,
  normalizeFixtureDetails,
  normalizeInjury,
  normalizeLeague,
  normalizeLineup,
  normalizeStandings,
  normalizeTeam,
} from './normalize';

/** Cache lifetimes in seconds, tuned for a 100 requests/day plan. */
export interface ApiFootballCacheTtls {
  readonly leagues: number;
  readonly teams: number;
  readonly fixtures: number;
  readonly fixtureDetails: number;
  readonly standings: number;
  readonly injuries: number;
  readonly lineups: number;
}

export const DEFAULT_CACHE_TTLS: ApiFootballCacheTtls = {
  leagues: 24 * 3600,
  teams: 24 * 3600,
  fixtures: 30 * 60,
  fixtureDetails: 30 * 60,
  standings: 6 * 3600,
  injuries: 6 * 3600,
  lineups: 15 * 60,
};

/** API-Football accepts at most 20 ids per `/fixtures?ids=` request. */
export const MAX_FIXTURE_IDS_PER_REQUEST = 20;
/** Safety cap on paginated endpoints so one call cannot drain the daily budget. */
const MAX_PAGES = 5;

export interface ApiFootballProviderOptions {
  readonly client: ApiFootballClient;
  readonly cacheTtls?: Partial<ApiFootballCacheTtls>;
}

export class ApiFootballProvider implements FootballDataProvider {
  readonly id: ProviderId = 'api-football';
  private readonly client: ApiFootballClient;
  private readonly ttl: ApiFootballCacheTtls;

  constructor(options: ApiFootballProviderOptions) {
    this.client = options.client;
    this.ttl = { ...DEFAULT_CACHE_TTLS, ...options.cacheTtls };
  }

  metrics(): ProviderMetricsSnapshot {
    return this.client.metrics();
  }

  async getLeagues(query: { readonly externalIds?: readonly string[] }, options?: RequestOptions): Promise<ProviderBatch<ProviderLeague>> {
    const ids = query.externalIds ? [...new Set(query.externalIds)] : undefined;
    // One id → targeted request. Several ids → a single unfiltered request beats N requests on a 100/day plan.
    const params: QueryParams = ids?.length === 1 ? { id: ids[0] } : {};
    const envelope = await this.fetch('/leagues', params, this.ttl.leagues, options, 'low');
    const batch = normalizeBatch(envelope.response, normalizeLeague);
    if (!ids || ids.length <= 1) return batch;

    const wanted = new Set(ids);
    return { items: batch.items.filter((league) => wanted.has(league.externalId)), skipped: batch.skipped };
  }

  async getTeams(season: SeasonRef, options?: RequestOptions): Promise<ProviderBatch<ProviderTeam>> {
    const envelope = await this.fetch('/teams', seasonParams(season), this.ttl.teams, options, 'low');
    return normalizeBatch(envelope.response, normalizeTeam);
  }

  async getFixtures(query: FixtureQuery, options?: RequestOptions): Promise<ProviderBatch<ProviderFixture>> {
    const status =
      query.status === 'upcoming'
        ? UPCOMING_STATUS_CODES.join('-')
        : query.status === 'completed'
          ? COMPLETED_STATUS_CODES.join('-')
          : undefined;

    const envelope = await this.fetch(
      '/fixtures',
      { ...seasonParams(query), from: query.from, to: query.to, status, timezone: 'UTC' },
      this.ttl.fixtures,
      options,
      'normal',
    );
    return normalizeBatch(envelope.response, normalizeFixture);
  }

  getUpcomingFixtures(season: SeasonRef, range: DateRange, options?: RequestOptions): Promise<ProviderBatch<ProviderFixture>> {
    return this.getFixtures({ ...season, ...range, status: 'upcoming' }, options);
  }

  getCompletedFixtures(season: SeasonRef, range: DateRange, options?: RequestOptions): Promise<ProviderBatch<ProviderFixture>> {
    return this.getFixtures({ ...season, ...range, status: 'completed' }, options);
  }

  async getFixtureDetails(fixtureExternalIds: readonly string[], options?: RequestOptions): Promise<ProviderBatch<FixtureDetails>> {
    const ids = [...new Set(fixtureExternalIds)];
    const items: FixtureDetails[] = [];
    const skipped: ProviderBatch<FixtureDetails>['skipped'][number][] = [];

    for (let i = 0; i < ids.length; i += MAX_FIXTURE_IDS_PER_REQUEST) {
      const chunk = ids.slice(i, i + MAX_FIXTURE_IDS_PER_REQUEST);
      const envelope = await this.fetch('/fixtures', { ids: chunk.join('-'), timezone: 'UTC' }, this.ttl.fixtureDetails, options, 'normal');
      const batch = normalizeBatch(envelope.response, normalizeFixtureDetails);
      items.push(...batch.items);
      skipped.push(...batch.skipped);
    }
    return { items, skipped };
  }

  async getMatchStatistics(fixtureExternalId: string, options?: RequestOptions): Promise<Availability<readonly TeamMatchStatistics[]>> {
    return this.optional(async () => {
      const { items } = await this.getFixtureDetails([fixtureExternalId], options);
      const statistics = items[0]?.statistics ?? [];
      if (statistics.length === 0) {
        return notCovered(`No statistics available for fixture ${fixtureExternalId}`);
      }
      return { available: true, data: statistics };
    });
  }

  async getStandings(season: SeasonRef, options?: RequestOptions): Promise<Availability<ProviderBatch<ProviderStanding>>> {
    return this.optional(async () => {
      const envelope = await this.fetch('/standings', seasonParams(season), this.ttl.standings, options, 'low');
      if (envelope.response.length === 0) {
        return notCovered(`No standings for league ${season.leagueExternalId} season ${season.year}`);
      }
      return { available: true, data: normalizeStandings(envelope.response) };
    });
  }

  async getInjuries(query: InjuryQuery, options?: RequestOptions): Promise<Availability<ProviderBatch<ProviderInjury>>> {
    const params: QueryParams = 'fixtureExternalId' in query ? { fixture: query.fixtureExternalId } : seasonParams(query);

    return this.optional(async () => {
      const raw: unknown[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const envelope = await this.fetch('/injuries', page === 1 ? params : { ...params, page }, this.ttl.injuries, options, 'low');
        raw.push(...envelope.response);
        if (!envelope.paging || envelope.paging.current >= envelope.paging.total) break;
      }
      return { available: true, data: normalizeBatch(raw, normalizeInjury) };
    });
  }

  async getLineups(fixtureExternalId: string, options?: RequestOptions): Promise<Availability<readonly FixtureLineup[]>> {
    return this.optional(async () => {
      const envelope = await this.fetch('/fixtures/lineups', { fixture: fixtureExternalId }, this.ttl.lineups, options, 'low');
      // An empty list means lineups have not been announced yet.
      const { items } = normalizeBatch(envelope.response, (raw) => normalizeLineup(raw, fixtureExternalId));
      return { available: true, data: items };
    });
  }

  private fetch(
    endpoint: ApiFootballEndpoint,
    params: QueryParams,
    ttlSeconds: number,
    options: RequestOptions | undefined,
    defaultPriority: RequestPriority,
  ) {
    return this.client.get(endpoint, params, {
      ttlSeconds,
      priority: options?.priority ?? defaultPriority,
      ...(options?.forceRefresh === undefined ? {} : { forceRefresh: options.forceRefresh }),
    });
  }

  /** Data that depends on the subscription plan: a plan restriction is a result, not an error. */
  private async optional<T>(load: () => Promise<Availability<T>>): Promise<Availability<T>> {
    try {
      return await load();
    } catch (error) {
      if (isProviderError(error, 'plan_restricted')) {
        return { available: false, reason: 'plan_restricted', message: error.message };
      }
      throw error;
    }
  }
}

function seasonParams(season: SeasonRef): QueryParams {
  return { league: season.leagueExternalId, season: season.year };
}

function notCovered<T>(message: string): Availability<T> {
  return { available: false, reason: 'not_covered', message };
}
