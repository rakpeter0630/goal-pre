import 'server-only';

import type {
  ActiveLeague,
  FixtureDetailsUpsertCounts,
  FixtureNeedingDetails,
  FixtureUpsertCounts,
  FootballDataRepository,
  UpsertCounts,
} from '@/application/ports/football-data-repository';
import type {
  FixtureDetails,
  MatchResult,
  ProviderFixture,
  ProviderId,
  ProviderSeason,
  ProviderTeam,
  TeamRef,
} from '@/domain/football/models';
import type { MatchResultInsert, TeamInsert, TeamMatchStatsInsert } from './database.types';
import type { ServiceSupabaseClient } from './service-client';

const CHUNK_SIZE = 500;
const NO_CHANGES: UpsertCounts = { inserted: 0, updated: 0 };

interface Timestamps {
  readonly created_at: string;
  readonly updated_at: string;
}

/** Rows inserted by an upsert have created_at = updated_at; updated rows do not (set_updated_at trigger). */
function countUpserted(rows: readonly Timestamps[]): UpsertCounts {
  const inserted = rows.filter((row) => row.created_at === row.updated_at).length;
  return { inserted, updated: rows.length - inserted };
}

function addCounts(a: UpsertCounts, b: UpsertCounts): UpsertCounts {
  return { inserted: a.inserted + b.inserted, updated: a.updated + b.updated };
}

function chunk<T>(items: readonly T[], size = CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'team';
}

/** Deterministic and collision-free: two clubs may share a name, never a provider id. */
export function teamSlug(team: TeamRef): string {
  return `${slugify(team.name)}-${team.externalId}`;
}

export function seasonExternalId(leagueExternalId: string, year: number): string {
  return `${leagueExternalId}:${year}`;
}

function seasonYearFromExternalId(externalId: string | null): number | null {
  const year = Number(externalId?.split(':')[1]);
  return Number.isInteger(year) ? year : null;
}

// Values that would violate table CHECK constraints are stored as null (unknown), not coerced.
const TEAM_CODE = /^[A-Z0-9]{2,4}$/;
const validTeamCode = (code: string | null) => (code && TEAM_CODE.test(code) ? code : null);
const validFounded = (year: number | null) => (year !== null && year >= 1850 && year <= 2100 ? year : null);

function resultRow(fixtureId: string, result: MatchResult, source: string): MatchResultInsert {
  return {
    fixture_id: fixtureId,
    home_goals: result.regulationTime.home,
    away_goals: result.regulationTime.away,
    home_goals_ht: result.halfTime?.home ?? null,
    away_goals_ht: result.halfTime?.away ?? null,
    home_goals_et: result.afterExtraTime?.home ?? null,
    away_goals_et: result.afterExtraTime?.away ?? null,
    home_penalties: result.penalties?.home ?? null,
    away_penalties: result.penalties?.away ?? null,
    is_final: true,
    source,
  };
}

/** Persists normalised provider data with the service-role client. */
export class SupabaseFootballDataRepository implements FootballDataRepository {
  constructor(
    private readonly db: ServiceSupabaseClient,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async listActiveLeagues(provider: ProviderId): Promise<readonly ActiveLeague[]> {
    const { data: leagues, error } = await this.db
      .from('leagues')
      .select('id, name, external_id')
      .eq('is_active', true)
      .eq('external_provider', provider)
      .not('external_id', 'is', null)
      .order('name');
    if (error) throw new Error(`leagues query failed: ${error.message}`);
    if (leagues.length === 0) return [];

    const { data: seasons, error: seasonsError } = await this.db
      .from('seasons')
      .select('id, league_id, external_id')
      .in('league_id', leagues.map((l) => l.id))
      .eq('is_current', true);
    if (seasonsError) throw new Error(`seasons query failed: ${seasonsError.message}`);

    const currentByLeague = new Map(seasons.map((s) => [s.league_id, s]));
    return leagues.flatMap((league) => {
      if (!league.external_id) return [];
      const season = currentByLeague.get(league.id);
      const year = seasonYearFromExternalId(season?.external_id ?? null);
      return [
        {
          leagueId: league.id,
          leagueExternalId: league.external_id,
          name: league.name,
          currentSeason: season && year !== null ? { id: season.id, year } : null,
        },
      ];
    });
  }

  async upsertSeasons(provider: ProviderId, leagueId: string, seasons: readonly ProviderSeason[]): Promise<UpsertCounts> {
    if (seasons.length === 0) return NO_CHANGES;

    // Only one current season per league (partial unique index): clear the old flag first.
    const current = seasons.find((s) => s.isCurrent);
    if (current) {
      const currentExternalId = seasonExternalId(current.leagueExternalId, current.year);
      const { error } = await this.db
        .from('seasons')
        .update({ is_current: false })
        .eq('league_id', leagueId)
        .eq('is_current', true)
        .or(`external_id.is.null,external_id.neq.${currentExternalId}`);
      if (error) throw new Error(`seasons current-flag reset failed: ${error.message}`);
    }

    const { data, error } = await this.db
      .from('seasons')
      .upsert(
        seasons.map((s) => ({
          league_id: leagueId,
          name: s.label,
          start_date: s.startDate,
          end_date: s.endDate,
          is_current: s.isCurrent,
          external_provider: provider,
          external_id: seasonExternalId(s.leagueExternalId, s.year),
        })),
        { onConflict: 'external_provider,external_id' },
      )
      .select('created_at, updated_at');
    if (error) throw new Error(`seasons upsert failed: ${error.message}`);
    return countUpserted(data);
  }

  async upsertTeams(provider: ProviderId, teams: readonly ProviderTeam[]): Promise<UpsertCounts> {
    let counts = NO_CHANGES;
    for (const part of chunk(teams)) {
      const rows: TeamInsert[] = part.map((team) => ({
        slug: teamSlug(team),
        name: team.name,
        code: validTeamCode(team.code),
        founded: validFounded(team.founded),
        venue_name: team.venue?.name ?? null,
        venue_city: team.venue?.city ?? null,
        logo_url: team.logoUrl,
        // NOT NULL column; the provider omitting the flag means "not known to be a national team".
        is_national_team: team.isNationalTeam ?? false,
        external_provider: provider,
        external_id: team.externalId,
      }));
      const { data, error } = await this.db
        .from('teams')
        .upsert(rows, { onConflict: 'external_provider,external_id' })
        .select('created_at, updated_at');
      if (error) throw new Error(`teams upsert failed: ${error.message}`);
      counts = addCounts(counts, countUpserted(data));
    }
    return counts;
  }

  async upsertFixtures(
    provider: ProviderId,
    target: { readonly leagueId: string; readonly seasonId: string },
    fixtures: readonly ProviderFixture[],
  ): Promise<FixtureUpsertCounts> {
    if (fixtures.length === 0) return { ...NO_CHANGES, results: NO_CHANGES };

    const teamIds = await this.ensureTeams(provider, fixtures.flatMap((f) => [f.homeTeam, f.awayTeam]));
    const syncedAt = this.clock().toISOString();

    let fixtureCounts = NO_CHANGES;
    let resultCounts = NO_CHANGES;

    for (const part of chunk(fixtures)) {
      const { data, error } = await this.db
        .from('fixtures')
        .upsert(
          part.map((f) => ({
            league_id: target.leagueId,
            season_id: target.seasonId,
            home_team_id: requireId(teamIds, f.homeTeam.externalId),
            away_team_id: requireId(teamIds, f.awayTeam.externalId),
            kickoff_at: f.kickoffAt,
            status: f.status,
            round: f.round,
            matchday: f.matchday,
            venue_name: f.venueName,
            venue_city: f.venueCity,
            referee: f.referee,
            external_provider: provider,
            external_id: f.externalId,
            last_synced_at: syncedAt,
          })),
          { onConflict: 'external_provider,external_id' },
        )
        .select('id, external_id, created_at, updated_at');
      if (error) throw new Error(`fixtures upsert failed: ${error.message}`);
      fixtureCounts = addCounts(fixtureCounts, countUpserted(data));

      const idByExternal = new Map(data.map((row) => [row.external_id, row.id]));
      const results = part.flatMap((f) => {
        const fixtureId = idByExternal.get(f.externalId);
        return f.result && fixtureId ? [resultRow(fixtureId, f.result, provider)] : [];
      });
      resultCounts = addCounts(resultCounts, await this.upsertResults(results));
    }

    return { ...fixtureCounts, results: resultCounts };
  }

  async upsertFixtureDetails(provider: ProviderId, details: readonly FixtureDetails[]): Promise<FixtureDetailsUpsertCounts> {
    if (details.length === 0) return { results: NO_CHANGES, statistics: NO_CHANGES };

    const { data: fixtures, error } = await this.db
      .from('fixtures')
      .select('id, external_id, home_team_id, away_team_id')
      .eq('external_provider', provider)
      .in('external_id', details.map((d) => d.fixture.externalId));
    if (error) throw new Error(`fixtures lookup failed: ${error.message}`);
    const byExternal = new Map(fixtures.map((f) => [f.external_id, f]));

    const results: MatchResultInsert[] = [];
    const stats: TeamMatchStatsInsert[] = [];

    for (const { fixture, statistics } of details) {
      const row = byExternal.get(fixture.externalId);
      if (!row) continue; // not synced yet; sync-fixtures will create it
      if (fixture.result) results.push(resultRow(row.id, fixture.result, provider));

      for (const s of statistics) {
        const isHome = s.teamExternalId === fixture.homeTeam.externalId;
        if (!isHome && s.teamExternalId !== fixture.awayTeam.externalId) continue;
        stats.push({
          fixture_id: row.id,
          team_id: isHome ? row.home_team_id : row.away_team_id,
          is_home: isHome,
          goals: fixture.result ? (isHome ? fixture.result.regulationTime.home : fixture.result.regulationTime.away) : null,
          expected_goals: s.expectedGoals,
          shots: s.shots,
          shots_on_target: s.shotsOnTarget !== null && s.shots !== null && s.shotsOnTarget > s.shots ? null : s.shotsOnTarget,
          possession_pct: s.possessionPct,
          passes: s.passes,
          pass_accuracy_pct: s.passAccuracyPct,
          corners: s.corners,
          fouls: s.fouls,
          offsides: s.offsides,
          yellow_cards: s.yellowCards,
          red_cards: s.redCards,
          saves: s.saves,
          source: provider,
        });
      }
    }

    const resultCounts = await this.upsertResults(results);

    let statCounts = NO_CHANGES;
    for (const part of chunk(stats)) {
      const { data, error: statsError } = await this.db
        .from('team_match_stats')
        .upsert(part, { onConflict: 'fixture_id,team_id' })
        .select('created_at, updated_at');
      if (statsError) throw new Error(`team_match_stats upsert failed: ${statsError.message}`);
      statCounts = addCounts(statCounts, countUpserted(data));
    }

    const syncedIds = details.flatMap((d) => {
      const row = byExternal.get(d.fixture.externalId);
      return row ? [row.id] : [];
    });
    if (syncedIds.length > 0) {
      const { error: markError } = await this.db
        .from('fixtures')
        .update({ details_synced_at: this.clock().toISOString() })
        .in('id', syncedIds);
      if (markError) throw new Error(`fixtures details_synced_at update failed: ${markError.message}`);
    }

    return { results: resultCounts, statistics: statCounts };
  }

  async findFixturesNeedingDetails(
    provider: ProviderId,
    query: { readonly finishedSince: string; readonly limit: number },
  ): Promise<readonly FixtureNeedingDetails[]> {
    const { data, error } = await this.db
      .from('fixtures')
      .select('id, external_id')
      .eq('external_provider', provider)
      .eq('status', 'finished')
      .is('details_synced_at', null)
      .gte('kickoff_at', query.finishedSince)
      .order('kickoff_at', { ascending: false })
      .limit(query.limit);
    if (error) throw new Error(`fixtures query failed: ${error.message}`);
    return data.map((row) => ({ fixtureId: row.id, externalId: row.external_id }));
  }

  /**
   * Makes sure every referenced team exists and returns external id → team id.
   * Existing teams are left untouched (fixture payloads carry less detail than /teams).
   */
  private async ensureTeams(provider: ProviderId, refs: readonly TeamRef[]): Promise<Map<string, string>> {
    const unique = [...new Map(refs.map((r) => [r.externalId, r])).values()];

    for (const part of chunk(unique)) {
      const { error } = await this.db.from('teams').upsert(
        part.map((team) => ({
          slug: teamSlug(team),
          name: team.name,
          logo_url: team.logoUrl,
          external_provider: provider,
          external_id: team.externalId,
        })),
        { onConflict: 'external_provider,external_id', ignoreDuplicates: true },
      );
      if (error) throw new Error(`teams insert failed: ${error.message}`);
    }

    const ids = new Map<string, string>();
    for (const part of chunk(unique.map((t) => t.externalId))) {
      const { data, error } = await this.db
        .from('teams')
        .select('id, external_id')
        .eq('external_provider', provider)
        .in('external_id', part);
      if (error) throw new Error(`teams lookup failed: ${error.message}`);
      for (const row of data) if (row.external_id) ids.set(row.external_id, row.id);
    }
    return ids;
  }

  private async upsertResults(rows: readonly MatchResultInsert[]): Promise<UpsertCounts> {
    if (rows.length === 0) return NO_CHANGES;
    const { data, error } = await this.db
      .from('match_results')
      .upsert([...rows], { onConflict: 'fixture_id' })
      .select('created_at, updated_at');
    if (error) throw new Error(`match_results upsert failed: ${error.message}`);
    return countUpserted(data);
  }
}

function requireId(ids: ReadonlyMap<string, string>, externalId: string): string {
  const id = ids.get(externalId);
  if (!id) throw new Error(`team ${externalId} could not be resolved`);
  return id;
}
