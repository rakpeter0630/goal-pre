import type {
  ActiveLeague,
  FixtureDetailsUpsertCounts,
  FixtureNeedingDetails,
  FixtureUpsertCounts,
  FootballDataRepository,
  UpsertCounts,
} from '@/application/ports/football-data-repository';
import type { SyncLogRepository, SyncRunCompletion, SyncRunStart } from '@/application/ports/sync-log-repository';
import type { FixtureDetails, ProviderFixture, ProviderSeason, ProviderTeam } from '@/domain/football/models';

export class InMemorySyncLogRepository implements SyncLogRepository {
  readonly runs = new Map<string, { start: SyncRunStart; completion?: SyncRunCompletion }>();
  private seq = 0;

  async start(run: SyncRunStart): Promise<string> {
    const id = `run-${++this.seq}`;
    this.runs.set(id, { start: run });
    return id;
  }

  async complete(runId: string, completion: SyncRunCompletion): Promise<void> {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`unknown run ${runId}`);
    run.completion = completion;
  }

  only() {
    const all = [...this.runs.values()];
    if (all.length !== 1) throw new Error(`expected exactly one run, got ${all.length}`);
    return all[0]!;
  }
}

function upsert<T>(store: Map<string, T>, key: string, value: T, counts: { inserted: number; updated: number }) {
  if (store.has(key)) counts.updated++;
  else counts.inserted++;
  store.set(key, value);
}

export class InMemoryFootballDataRepository implements FootballDataRepository {
  readonly seasons = new Map<string, ProviderSeason>();
  readonly teams = new Map<string, ProviderTeam | { externalId: string; name: string }>();
  readonly fixtures = new Map<string, ProviderFixture & { leagueId: string; seasonId: string; detailsSynced: boolean }>();
  readonly results = new Map<string, NonNullable<ProviderFixture['result']>>();
  readonly statistics = new Map<string, FixtureDetails['statistics'][number]>();
  failListLeagues: Error | null = null;

  constructor(public leagues: ActiveLeague[] = []) {}

  async listActiveLeagues(): Promise<readonly ActiveLeague[]> {
    if (this.failListLeagues) throw this.failListLeagues;
    return this.leagues;
  }

  async upsertSeasons(_provider: string, _leagueId: string, seasons: readonly ProviderSeason[]): Promise<UpsertCounts> {
    const counts = { inserted: 0, updated: 0 };
    for (const s of seasons) upsert(this.seasons, `${s.leagueExternalId}:${s.year}`, s, counts);
    return counts;
  }

  async upsertTeams(_provider: string, teams: readonly ProviderTeam[]): Promise<UpsertCounts> {
    const counts = { inserted: 0, updated: 0 };
    for (const t of teams) upsert(this.teams, t.externalId, t, counts);
    return counts;
  }

  async upsertFixtures(
    _provider: string,
    target: { leagueId: string; seasonId: string },
    fixtures: readonly ProviderFixture[],
  ): Promise<FixtureUpsertCounts> {
    const counts = { inserted: 0, updated: 0 };
    const results = { inserted: 0, updated: 0 };
    for (const f of fixtures) {
      for (const team of [f.homeTeam, f.awayTeam]) if (!this.teams.has(team.externalId)) this.teams.set(team.externalId, team);
      const previous = this.fixtures.get(f.externalId);
      upsert(this.fixtures, f.externalId, { ...f, ...target, detailsSynced: previous?.detailsSynced ?? false }, counts);
      if (f.result) upsert(this.results, f.externalId, f.result, results);
    }
    return { ...counts, results };
  }

  async upsertFixtureDetails(_provider: string, details: readonly FixtureDetails[]): Promise<FixtureDetailsUpsertCounts> {
    const results = { inserted: 0, updated: 0 };
    const statistics = { inserted: 0, updated: 0 };
    for (const d of details) {
      const stored = this.fixtures.get(d.fixture.externalId);
      if (!stored) continue;
      if (d.fixture.result) upsert(this.results, d.fixture.externalId, d.fixture.result, results);
      for (const s of d.statistics) upsert(this.statistics, `${s.fixtureExternalId}:${s.teamExternalId}`, s, statistics);
      stored.detailsSynced = true;
    }
    return { results, statistics };
  }

  async findFixturesNeedingDetails(_provider: string, query: { finishedSince: string; limit: number }): Promise<readonly FixtureNeedingDetails[]> {
    return [...this.fixtures.values()]
      .filter((f) => f.status === 'finished' && !f.detailsSynced && f.kickoffAt >= query.finishedSince)
      .slice(0, query.limit)
      .map((f) => ({ fixtureId: `db-${f.externalId}`, externalId: f.externalId }));
  }
}
