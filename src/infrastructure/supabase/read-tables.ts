import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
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
import type { Database, PredictionHistoryViewRow } from './database.types';

type Client = SupabaseClient<Database>;

/** PostgREST returns at most this many rows per request by default. */
const PAGE = 1000;
const ID_CHUNK = 150;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isUuid = (id: string) => UUID.test(id);
const toNumber = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function chunks<T>(items: readonly T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

const FIXTURE_COLUMNS =
  'id, league_id, season_id, home_team_id, away_team_id, kickoff_at, status, round, venue_name, venue_city, referee, is_neutral_venue, last_synced_at, details_synced_at';

/**
 * ReadTables backed by Supabase, using the visitor's session client: every
 * query runs under RLS, so public visitors only see published data.
 */
export class SupabaseReadTables implements ReadTables, AdminReadTables {
  constructor(private readonly db: Client) {}

  async leagues(filter: { slug?: string; ids?: readonly string[] } = {}): Promise<LeagueRecord[]> {
    let q = this.db.from('leagues').select('id, slug, name, short_name, type, country_name, logo_url, display_order').eq('is_active', true);
    if (filter.slug) q = q.eq('slug', filter.slug);
    if (filter.ids) {
      const ids = filter.ids.filter(isUuid);
      if (ids.length === 0) return [];
      q = q.in('id', ids);
    }
    const { data, error } = await q.order('display_order');
    if (error) fail('leagues query', error);
    return data.map((l) => ({
      id: l.id,
      slug: l.slug,
      name: l.name,
      shortName: l.short_name,
      type: l.type,
      countryName: l.country_name,
      logoUrl: l.logo_url,
      displayOrder: l.display_order,
    }));
  }

  async currentSeason(leagueId: string): Promise<SeasonRecord | null> {
    if (!isUuid(leagueId)) return null;
    const { data, error } = await this.db
      .from('seasons')
      .select('id, league_id, name, start_date, end_date, is_current')
      .eq('league_id', leagueId)
      .eq('is_current', true)
      .maybeSingle();
    if (error) fail('seasons query', error);
    return data ? { id: data.id, leagueId: data.league_id, name: data.name, startDate: data.start_date, endDate: data.end_date, isCurrent: data.is_current } : null;
  }

  async teams(filter: { ids?: readonly string[]; slug?: string }): Promise<TeamRecord[]> {
    const map = (t: Database['public']['Tables']['teams']['Row']): TeamRecord => ({
      id: t.id,
      slug: t.slug,
      name: t.name,
      shortName: t.short_name,
      code: t.code,
      logoUrl: t.logo_url,
      venueName: t.venue_name,
      venueCity: t.venue_city,
    });
    if (filter.slug) {
      const { data, error } = await this.db.from('teams').select('*').eq('slug', filter.slug).limit(1);
      if (error) fail('teams query', error);
      return data.map(map);
    }
    const ids = (filter.ids ?? []).filter(isUuid);
    const out: TeamRecord[] = [];
    for (const part of chunks(ids)) {
      const { data, error } = await this.db.from('teams').select('*').in('id', part);
      if (error) fail('teams query', error);
      out.push(...data.map(map));
    }
    return out;
  }

  async fixtures(query: FixtureQuery): Promise<FixtureRecord[]> {
    let q = this.db.from('fixtures').select(FIXTURE_COLUMNS);

    if (query.ids) {
      const ids = query.ids.filter(isUuid);
      if (ids.length === 0) return [];
      q = q.in('id', ids.slice(0, ID_CHUNK));
    }
    if (query.leagueIds) q = q.in('league_id', query.leagueIds.filter(isUuid));
    if (query.seasonId) q = q.eq('season_id', query.seasonId);
    if (query.teamIds) {
      const ids = query.teamIds.filter(isUuid).slice(0, ID_CHUNK);
      if (ids.length === 0) return [];
      // Only validated UUIDs are interpolated into the filter string.
      q = q.or(`home_team_id.in.(${ids.join(',')}),away_team_id.in.(${ids.join(',')})`);
    }
    if (query.between) {
      const [a, b] = query.between;
      if (!isUuid(a) || !isUuid(b)) return [];
      q = q.or(`and(home_team_id.eq.${a},away_team_id.eq.${b}),and(home_team_id.eq.${b},away_team_id.eq.${a})`);
    }
    if (query.from) q = q.gte('kickoff_at', query.from);
    if (query.to) q = q.lt('kickoff_at', query.to);
    if (query.statuses) q = q.in('status', [...query.statuses]);

    const { data, error } = await q
      .order('kickoff_at', { ascending: query.order === 'asc' })
      .order('id')
      .limit(Math.min(query.limit, PAGE));
    if (error) fail('fixtures query', error);
    return data.map((f) => ({
      id: f.id,
      leagueId: f.league_id,
      seasonId: f.season_id,
      homeTeamId: f.home_team_id,
      awayTeamId: f.away_team_id,
      kickoffAt: f.kickoff_at,
      status: f.status,
      round: f.round,
      venueName: f.venue_name,
      venueCity: f.venue_city,
      referee: f.referee,
      neutralVenue: f.is_neutral_venue,
      lastSyncedAt: f.last_synced_at,
      detailsSyncedAt: f.details_synced_at,
    }));
  }

  async results(fixtureIds: readonly string[]): Promise<ResultRecord[]> {
    const out: ResultRecord[] = [];
    for (const part of chunks(fixtureIds.filter(isUuid))) {
      const { data, error } = await this.db.from('match_results').select('*').in('fixture_id', part).eq('is_final', true);
      if (error) fail('match_results query', error);
      out.push(
        ...data.map((r) => ({
          fixtureId: r.fixture_id,
          homeGoals: r.home_goals,
          awayGoals: r.away_goals,
          homeGoalsHt: r.home_goals_ht,
          awayGoalsHt: r.away_goals_ht,
          homeGoalsEt: r.home_goals_et,
          awayGoalsEt: r.away_goals_et,
          homePenalties: r.home_penalties,
          awayPenalties: r.away_penalties,
          updatedAt: r.updated_at,
        })),
      );
    }
    return out;
  }

  async teamStats(fixtureIds: readonly string[]): Promise<TeamStatsRecord[]> {
    const out: TeamStatsRecord[] = [];
    for (const part of chunks(fixtureIds.filter(isUuid))) {
      const { data, error } = await this.db
        .from('team_match_stats')
        .select('fixture_id, team_id, expected_goals, shots, shots_on_target, possession_pct, corners')
        .in('fixture_id', part);
      if (error) fail('team_match_stats query', error);
      out.push(
        ...data.map((s) => ({
          fixtureId: s.fixture_id,
          teamId: s.team_id,
          expectedGoals: toNumber(s.expected_goals),
          shots: s.shots,
          shotsOnTarget: s.shots_on_target,
          possessionPct: toNumber(s.possession_pct),
          corners: s.corners,
        })),
      );
    }
    return out;
  }

  async publishedPredictions(fixtureIds: readonly string[]): Promise<PredictionRecord[]> {
    const out: PredictionRecord[] = [];
    for (const part of chunks(fixtureIds.filter(isUuid))) {
      const { data, error } = await this.db.from('predictions').select('*').in('fixture_id', part).eq('status', 'published');
      if (error) fail('predictions query', error);
      out.push(
        ...data.map((p) => ({
          id: p.id,
          fixtureId: p.fixture_id,
          modelName: p.model_name,
          modelVersion: p.model_version,
          expectedGoalsHome: Number(p.expected_goals_home),
          expectedGoalsAway: Number(p.expected_goals_away),
          probHome: Number(p.prob_home_win),
          probDraw: Number(p.prob_draw),
          probAway: Number(p.prob_away_win),
          scoreHome: p.most_likely_home_goals,
          scoreAway: p.most_likely_away_goals,
          probOver25: toNumber(p.prob_over_2_5),
          probBtts: toNumber(p.prob_btts),
          analysis: p.analysis,
          generatedAt: p.generated_at,
          publishedAt: p.published_at,
        })),
      );
    }
    return out;
  }

  async predictionScores(predictionId: string): Promise<ScoreRecord[]> {
    if (!isUuid(predictionId)) return [];
    const { data, error } = await this.db
      .from('prediction_scores')
      .select('home_goals, away_goals, probability')
      .eq('prediction_id', predictionId)
      .order('probability', { ascending: false })
      .limit(PAGE);
    if (error) fail('prediction_scores query', error);
    return data.map((s) => ({ homeGoals: s.home_goals, awayGoals: s.away_goals, probability: Number(s.probability) }));
  }

  async predictionHistory(q: { leagueId?: string; fixtureIds?: readonly string[]; outcomeCorrect?: boolean; limit: number; offset: number }) {
    const rows: HistoryRecord[] = [];
    let total = 0;
    for (let offset = q.offset; rows.length < q.limit; offset += PAGE) {
      let query = this.db.from('public_prediction_history').select('*', { count: 'exact' });
      if (q.leagueId) query = query.eq('league_id', q.leagueId);
      if (q.fixtureIds) query = query.in('fixture_id', q.fixtureIds.filter(isUuid).slice(0, ID_CHUNK));
      if (q.outcomeCorrect !== undefined) query = query.eq('outcome_correct', q.outcomeCorrect);
      const size = Math.min(PAGE, q.limit - rows.length);
      const { data, error, count } = await query
        .order('kickoff_at', { ascending: false })
        .order('fixture_id')
        .range(offset, offset + size - 1);
      if (error) fail('prediction history query', error);
      total = count ?? total;
      rows.push(...data.map(historyRecord));
      if (data.length < size) break;
    }
    return { rows, total };
  }

  async syncLogs(limit: number): Promise<SyncLogRecord[]> {
    const { data, error } = await this.db.from('api_sync_logs').select('*').order('started_at', { ascending: false }).limit(limit);
    if (error) fail('api_sync_logs query', error);
    return data.map((l) => ({
      id: l.id,
      provider: l.provider,
      jobName: l.job_name,
      status: l.status,
      triggeredBy: l.triggered_by,
      startedAt: l.started_at,
      finishedAt: l.finished_at,
      durationMs: l.duration_ms,
      requestCount: l.request_count,
      recordsFetched: l.records_fetched,
      recordsInserted: l.records_inserted,
      recordsUpdated: l.records_updated,
      recordsFailed: l.records_failed,
      quotaRemaining: l.quota_remaining,
      errorMessage: l.error_message,
    }));
  }

  async apiRequestsToday(provider: string): Promise<number | null> {
    const today = new Date();
    const dayStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())).toISOString();
    const { data, error } = await this.db
      .from('api_request_usage')
      .select('request_count')
      .eq('provider', provider)
      .eq('window_kind', 'day')
      .eq('window_start', dayStart)
      .maybeSingle();
    if (error) fail('api_request_usage query', error);
    return data ? data.request_count : 0;
  }
}

function historyRecord(r: PredictionHistoryViewRow): HistoryRecord {
  return {
    predictionId: r.prediction_id,
    fixtureId: r.fixture_id,
    leagueId: r.league_id,
    kickoffAt: r.kickoff_at,
    homeTeamId: r.home_team_id,
    awayTeamId: r.away_team_id,
    modelVersion: r.model_version,
    probHome: Number(r.prob_home_win),
    probDraw: Number(r.prob_draw),
    probAway: Number(r.prob_away_win),
    expectedGoalsHome: Number(r.expected_goals_home),
    expectedGoalsAway: Number(r.expected_goals_away),
    predictedOutcome: r.predicted_outcome,
    actualOutcome: r.actual_outcome,
    predictedScore: { home: r.predicted_home_goals, away: r.predicted_away_goals },
    actualScore: { home: r.actual_home_goals, away: r.actual_away_goals },
    outcomeCorrect: r.outcome_correct,
    exactScoreCorrect: r.exact_score_correct,
    brier: Number(r.brier_score),
    logLoss: Number(r.log_loss),
    rps: toNumber(r.ranked_probability_score),
    evaluatedAt: r.evaluated_at,
  };
}
