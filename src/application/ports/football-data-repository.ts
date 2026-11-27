import type {
  FixtureDetails,
  IsoDateTime,
  ProviderFixture,
  ProviderId,
  ProviderSeason,
  ProviderTeam,
} from '@/domain/football/models';

export interface ActiveLeague {
  readonly leagueId: string;
  readonly leagueExternalId: string;
  readonly name: string;
  readonly currentSeason: { readonly id: string; readonly year: number } | null;
}

export interface UpsertCounts {
  readonly inserted: number;
  readonly updated: number;
}

export interface FixtureUpsertCounts extends UpsertCounts {
  readonly results: UpsertCounts;
}

export interface FixtureDetailsUpsertCounts {
  readonly results: UpsertCounts;
  readonly statistics: UpsertCounts;
}

export interface FixtureNeedingDetails {
  readonly fixtureId: string;
  readonly externalId: string;
}

/** Persistence port for normalised provider data. */
export interface FootballDataRepository {
  listActiveLeagues(provider: ProviderId): Promise<readonly ActiveLeague[]>;
  upsertSeasons(provider: ProviderId, leagueId: string, seasons: readonly ProviderSeason[]): Promise<UpsertCounts>;
  upsertTeams(provider: ProviderId, teams: readonly ProviderTeam[]): Promise<UpsertCounts>;
  /** Upserts fixtures (creating any unseen teams) and the results of finished ones. */
  upsertFixtures(
    provider: ProviderId,
    target: { readonly leagueId: string; readonly seasonId: string },
    fixtures: readonly ProviderFixture[],
  ): Promise<FixtureUpsertCounts>;
  /** Upserts results and team statistics, and marks the fixtures' details as synced. */
  upsertFixtureDetails(provider: ProviderId, details: readonly FixtureDetails[]): Promise<FixtureDetailsUpsertCounts>;
  /** Finished fixtures whose details have not been fetched yet. */
  findFixturesNeedingDetails(
    provider: ProviderId,
    query: { readonly finishedSince: IsoDateTime; readonly limit: number },
  ): Promise<readonly FixtureNeedingDetails[]>;
}
