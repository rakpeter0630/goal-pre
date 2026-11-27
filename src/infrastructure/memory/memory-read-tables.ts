/**
 * In-memory ReadTables over a fixed dataset. Used by development fixtures
 * and tests. The filter semantics match SupabaseReadTables
 * (`from` inclusive, `to` exclusive, published predictions only).
 */
import type {
  AdminReadTables,
  FixtureQuery,
  FixtureRecord,
  HistoryRecord,
  LeagueRecord,
  PredictionRecord,
  ReadTables,
  ResultRecord,
  ScoreRecord,
  SeasonRecord,
  SyncLogRecord,
  TeamRecord,
  TeamStatsRecord,
} from '@/application/ports/read-tables';

export interface MemoryDataset {
  readonly leagues: readonly LeagueRecord[];
  readonly seasons: readonly SeasonRecord[];
  readonly teams: readonly TeamRecord[];
  readonly fixtures: readonly FixtureRecord[];
  readonly results: readonly ResultRecord[];
  readonly teamStats: readonly TeamStatsRecord[];
  readonly predictions: readonly (PredictionRecord & { readonly status: 'draft' | 'published' | 'superseded' | 'void' })[];
  readonly scores: ReadonlyMap<string, readonly ScoreRecord[]>;
  readonly history: readonly HistoryRecord[];
  readonly syncLogs: readonly SyncLogRecord[];
  readonly apiRequestsToday: number | null;
}

export class MemoryReadTables implements ReadTables, AdminReadTables {
  constructor(private readonly data: MemoryDataset) {}

  async leagues(filter: { slug?: string; ids?: readonly string[] } = {}): Promise<LeagueRecord[]> {
    return this.data.leagues.filter((l) => (!filter.slug || l.slug === filter.slug) && (!filter.ids || filter.ids.includes(l.id)));
  }

  async currentSeason(leagueId: string): Promise<SeasonRecord | null> {
    return this.data.seasons.find((s) => s.leagueId === leagueId && s.isCurrent) ?? null;
  }

  async teams(filter: { ids?: readonly string[]; slug?: string }): Promise<TeamRecord[]> {
    return this.data.teams.filter((t) => (!filter.slug || t.slug === filter.slug) && (!filter.ids || filter.ids.includes(t.id)));
  }

  async fixtures(q: FixtureQuery): Promise<FixtureRecord[]> {
    const from = q.from ? Date.parse(q.from) : null;
    const to = q.to ? Date.parse(q.to) : null;
    return this.data.fixtures
      .filter((f) => {
        const t = Date.parse(f.kickoffAt);
        if (q.ids && !q.ids.includes(f.id)) return false;
        if (q.leagueIds && !q.leagueIds.includes(f.leagueId)) return false;
        if (q.seasonId && f.seasonId !== q.seasonId) return false;
        if (q.teamIds && !q.teamIds.includes(f.homeTeamId) && !q.teamIds.includes(f.awayTeamId)) return false;
        if (q.between) {
          const [a, b] = q.between;
          if (!((f.homeTeamId === a && f.awayTeamId === b) || (f.homeTeamId === b && f.awayTeamId === a))) return false;
        }
        if (from !== null && t < from) return false;
        if (to !== null && t >= to) return false;
        if (q.statuses && !q.statuses.includes(f.status)) return false;
        return true;
      })
      .sort((a, b) => (q.order === 'asc' ? 1 : -1) * (Date.parse(a.kickoffAt) - Date.parse(b.kickoffAt)) || a.id.localeCompare(b.id))
      .slice(0, q.limit);
  }

  async results(fixtureIds: readonly string[]): Promise<ResultRecord[]> {
    const ids = new Set(fixtureIds);
    return this.data.results.filter((r) => ids.has(r.fixtureId));
  }

  async teamStats(fixtureIds: readonly string[]): Promise<TeamStatsRecord[]> {
    const ids = new Set(fixtureIds);
    return this.data.teamStats.filter((s) => ids.has(s.fixtureId));
  }

  async publishedPredictions(fixtureIds: readonly string[]): Promise<PredictionRecord[]> {
    const ids = new Set(fixtureIds);
    return this.data.predictions.filter((p) => p.status === 'published' && ids.has(p.fixtureId));
  }

  async predictionScores(predictionId: string): Promise<ScoreRecord[]> {
    return [...(this.data.scores.get(predictionId) ?? [])];
  }

  async predictionHistory(q: { leagueId?: string; fixtureIds?: readonly string[]; outcomeCorrect?: boolean; limit: number; offset: number }) {
    const rows = this.data.history
      .filter(
        (r) =>
          (!q.leagueId || r.leagueId === q.leagueId) &&
          (!q.fixtureIds || q.fixtureIds.includes(r.fixtureId)) &&
          (q.outcomeCorrect === undefined || r.outcomeCorrect === q.outcomeCorrect),
      )
      .sort((a, b) => Date.parse(b.kickoffAt) - Date.parse(a.kickoffAt) || a.fixtureId.localeCompare(b.fixtureId));
    return { rows: rows.slice(q.offset, q.offset + q.limit), total: rows.length };
  }

  async syncLogs(limit: number): Promise<SyncLogRecord[]> {
    return [...this.data.syncLogs].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).slice(0, limit);
  }

  async apiRequestsToday(): Promise<number | null> {
    return this.data.apiRequestsToday;
  }
}
