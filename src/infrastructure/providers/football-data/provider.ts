import { ProviderError } from '@/application/errors/provider-error';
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
import type { FootballDataClient, QueryParams } from './client';
import { COMPLETED_STATUS_CODES, UPCOMING_STATUS_CODES, normalizeBatch, normalizeCompetition, normalizeMatch, normalizeTeam } from './normalize';
import { competitionsResponseSchema, matchesResponseSchema, teamsResponseSchema } from './schemas';

/** Cache lifetimes in seconds. */
export interface FootballDataCacheTtls {
  readonly competitions: number;
  readonly teams: number;
  readonly matches: number;
}

export const DEFAULT_CACHE_TTLS: FootballDataCacheTtls = {
  competitions: 24 * 3600,
  teams: 24 * 3600,
  matches: 30 * 60,
};

/** Keeps `/matches?ids=` URLs short. */
export const MAX_MATCH_IDS_PER_REQUEST = 20;

export interface FootballDataProviderOptions {
  readonly client: FootballDataClient;
  readonly cacheTtls?: Partial<FootballDataCacheTtls>;
}

/**
 * football-data.org adapter (free tier). Covers competitions, teams, fixtures
 * and results. Match statistics, lineups and injuries are not part of the free
 * tier and are reported as `not_covered`.
 */
export class FootballDataOrgProvider implements FootballDataProvider {
  readonly id: ProviderId = 'football-data';
  private readonly client: FootballDataClient;
  private readonly ttl: FootballDataCacheTtls;

  constructor(options: FootballDataProviderOptions) {
    this.client = options.client;
    this.ttl = { ...DEFAULT_CACHE_TTLS, ...options.cacheTtls };
  }

  metrics(): ProviderMetricsSnapshot {
    return this.client.metrics();
  }

  async getLeagues(query: { readonly externalIds?: readonly string[] }, options?: RequestOptions): Promise<ProviderBatch<ProviderLeague>> {
    // One request lists every competition the plan covers, with its current season.
    const body = await this.fetch('/competitions', {}, this.ttl.competitions, options, 'low', competitionsResponseSchema);
    const batch = normalizeBatch(body.competitions, normalizeCompetition);
    if (!query.externalIds) return batch;

    const wanted = new Set(query.externalIds);
    return { items: batch.items.filter((league) => wanted.has(league.externalId)), skipped: batch.skipped };
  }

  async getTeams(season: SeasonRef, options?: RequestOptions): Promise<ProviderBatch<ProviderTeam>> {
    const body = await this.fetch(
      `/competitions/${encodeURIComponent(season.leagueExternalId)}/teams`,
      { season: season.year },
      this.ttl.teams,
      options,
      'low',
      teamsResponseSchema,
    );
    return normalizeBatch(body.teams, normalizeTeam);
  }

  async getFixtures(query: FixtureQuery, options?: RequestOptions): Promise<ProviderBatch<ProviderFixture>> {
    const status =
      query.status === 'upcoming'
        ? UPCOMING_STATUS_CODES.join(',')
        : query.status === 'completed'
          ? COMPLETED_STATUS_CODES.join(',')
          : undefined;

    const body = await this.fetch(
      `/competitions/${encodeURIComponent(query.leagueExternalId)}/matches`,
      { season: query.year, dateFrom: query.from, dateTo: query.to, status },
      this.ttl.matches,
      options,
      'normal',
      matchesResponseSchema,
    );
    return normalizeBatch(body.matches, normalizeMatch);
  }

  getUpcomingFixtures(season: SeasonRef, range: DateRange, options?: RequestOptions): Promise<ProviderBatch<ProviderFixture>> {
    return this.getFixtures({ ...season, ...range, status: 'upcoming' }, options);
  }

  getCompletedFixtures(season: SeasonRef, range: DateRange, options?: RequestOptions): Promise<ProviderBatch<ProviderFixture>> {
    return this.getFixtures({ ...season, ...range, status: 'completed' }, options);
  }

  /** Confirmed results only: the free tier has no statistics or lineups. */
  async getFixtureDetails(fixtureExternalIds: readonly string[], options?: RequestOptions): Promise<ProviderBatch<FixtureDetails>> {
    const ids = [...new Set(fixtureExternalIds)];
    const items: FixtureDetails[] = [];
    const skipped: ProviderBatch<FixtureDetails>['skipped'][number][] = [];

    for (let i = 0; i < ids.length; i += MAX_MATCH_IDS_PER_REQUEST) {
      const chunk = ids.slice(i, i + MAX_MATCH_IDS_PER_REQUEST);
      const body = await this.fetch('/matches', { ids: chunk.join(',') }, this.ttl.matches, options, 'normal', matchesResponseSchema);
      const batch = normalizeBatch(body.matches, normalizeMatch);
      items.push(...batch.items.map((fixture) => ({ fixture, statistics: [], lineups: [] })));
      skipped.push(...batch.skipped);
    }
    return { items, skipped };
  }

  async getMatchStatistics(fixtureExternalId: string): Promise<Availability<readonly TeamMatchStatistics[]>> {
    return notCovered(`football-data.org free tier has no statistics (fixture ${fixtureExternalId})`);
  }

  async getStandings(season: SeasonRef): Promise<Availability<ProviderBatch<ProviderStanding>>> {
    return notCovered(`Standings are not synced from football-data.org (league ${season.leagueExternalId})`);
  }

  async getInjuries(_query: InjuryQuery): Promise<Availability<ProviderBatch<ProviderInjury>>> {
    return notCovered('football-data.org free tier has no injury data');
  }

  async getLineups(fixtureExternalId: string): Promise<Availability<readonly FixtureLineup[]>> {
    return notCovered(`football-data.org free tier has no lineups (fixture ${fixtureExternalId})`);
  }

  private async fetch<T>(
    path: string,
    params: QueryParams,
    ttlSeconds: number,
    options: RequestOptions | undefined,
    defaultPriority: RequestPriority,
    schema: { safeParse(data: unknown): { success: true; data: T } | { success: false; error: { issues: unknown[] } } },
  ): Promise<T> {
    const body = await this.client.get(path, params, {
      ttlSeconds,
      priority: options?.priority ?? defaultPriority,
      ...(options?.forceRefresh === undefined ? {} : { forceRefresh: options.forceRefresh }),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new ProviderError('invalid_response', 'Unexpected football-data.org response shape', {
        provider: this.id,
        endpoint: path,
        details: parsed.error.issues.slice(0, 5),
      });
    }
    return parsed.data;
  }
}

function notCovered<T>(message: string): Availability<T> {
  return { available: false, reason: 'not_covered', message };
}
