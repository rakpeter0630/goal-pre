import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { PRIMARY_PROVIDER } from '@/domain/football/models';

type Client = SupabaseClient<Database>;
type Tables = Database['public']['Tables'];

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

export type AdminLeague = Tables['leagues']['Row'] & { readonly seasons: readonly Tables['seasons']['Row'][] };

export interface AdminFixtureRow {
  readonly id: string;
  readonly kickoffAt: string;
  readonly status: Tables['fixtures']['Row']['status'];
  readonly isPublished: boolean;
  readonly leagueName: string;
  readonly home: string;
  readonly away: string;
  readonly result: string | null;
  readonly prediction: { readonly status: string; readonly modelVersion: string; readonly generatedAt: string } | null;
  readonly lastSyncedAt: string | null;
  readonly detailsSyncedAt: string | null;
}

export interface AdminPredictionRow {
  readonly id: string;
  readonly fixtureId: string;
  readonly match: string;
  readonly kickoffAt: string | null;
  readonly status: Tables['predictions']['Row']['status'];
  readonly modelVersion: string;
  readonly generatedAt: string;
  readonly publishedAt: string | null;
  readonly supersededAt: string | null;
  readonly probabilities: { readonly home: number; readonly draw: number; readonly away: number };
  readonly score: string;
  readonly evaluation: { readonly outcomeCorrect: boolean; readonly brier: number } | null;
}

/**
 * Admin reads and writes through the signed-in admin's own session. Every
 * statement is authorised again by RLS (`is_admin()` policies), in addition
 * to the server-side requireAdmin() check.
 */
export class SupabaseAdminRepository {
  constructor(private readonly db: Client) {}

  async leaguesWithSeasons(): Promise<AdminLeague[]> {
    const [{ data: leagues, error }, { data: seasons, error: sError }] = await Promise.all([
      this.db.from('leagues').select('*').order('display_order').order('name'),
      this.db.from('seasons').select('*').order('start_date', { ascending: false }),
    ]);
    if (error) fail('leagues query', error);
    if (sError) fail('seasons query', sError);
    return leagues.map((l) => ({ ...l, seasons: seasons.filter((s) => s.league_id === l.id) }));
  }

  async updateLeague(id: string, patch: { is_active: boolean; auto_publish_fixtures: boolean; display_order: number }): Promise<void> {
    const { error } = await this.db.from('leagues').update(patch).eq('id', id);
    if (error) fail('league update', error);
  }

  async createLeague(input: { slug: string; name: string; short_name: string | null; type: Tables['leagues']['Row']['type']; country_name: string | null; external_id: string | null }): Promise<void> {
    const { error } = await this.db.from('leagues').insert({
      ...input,
      external_provider: input.external_id ? PRIMARY_PROVIDER : null,
      is_active: false,
      display_order: 100,
    });
    if (error) fail('league insert', error);
  }

  /** Only one current season per league (partial unique index): clear the old one first. */
  async setCurrentSeason(leagueId: string, seasonId: string): Promise<void> {
    const { error } = await this.db.from('seasons').update({ is_current: false }).eq('league_id', leagueId).eq('is_current', true).neq('id', seasonId);
    if (error) fail('season reset', error);
    const { error: setError } = await this.db.from('seasons').update({ is_current: true }).eq('id', seasonId).eq('league_id', leagueId);
    if (setError) fail('season update', setError);
  }

  async setFixturePublished(id: string, published: boolean): Promise<void> {
    const { error } = await this.db.from('fixtures').update({ is_published: published }).eq('id', id);
    if (error) fail('fixture update', error);
  }

  async fixtures(q: { leagueId?: string | undefined; status?: Tables['fixtures']['Row']['status'] | undefined; from: string; to: string; limit: number }): Promise<AdminFixtureRow[]> {
    let query = this.db
      .from('fixtures')
      .select('id, league_id, home_team_id, away_team_id, kickoff_at, status, is_published, last_synced_at, details_synced_at')
      .gte('kickoff_at', q.from)
      .lt('kickoff_at', q.to);
    if (q.leagueId) query = query.eq('league_id', q.leagueId);
    if (q.status) query = query.eq('status', q.status);
    const { data: fixtures, error } = await query.order('kickoff_at').limit(q.limit);
    if (error) fail('fixtures query', error);
    if (fixtures.length === 0) return [];

    const ids = fixtures.map((f) => f.id);
    const teamIds = [...new Set(fixtures.flatMap((f) => [f.home_team_id, f.away_team_id]))];
    const [teams, leagues, results, predictions] = await Promise.all([
      this.db.from('teams').select('id, name').in('id', teamIds),
      this.db.from('leagues').select('id, name').in('id', [...new Set(fixtures.map((f) => f.league_id))]),
      this.db.from('match_results').select('fixture_id, home_goals, away_goals').in('fixture_id', ids),
      this.db.from('predictions').select('fixture_id, status, model_version, generated_at').in('fixture_id', ids).in('status', ['published', 'draft']),
    ]);
    for (const r of [teams, leagues, results, predictions]) if (r.error) fail('fixture lookups', r.error);
    const teamName = new Map((teams.data ?? []).map((t) => [t.id, t.name]));
    const leagueName = new Map((leagues.data ?? []).map((l) => [l.id, l.name]));
    const result = new Map((results.data ?? []).map((r) => [r.fixture_id, `${r.home_goals}–${r.away_goals}`]));
    const prediction = new Map<string, { status: string; modelVersion: string; generatedAt: string }>();
    for (const p of predictions.data ?? []) {
      if (!prediction.has(p.fixture_id) || p.status === 'published') prediction.set(p.fixture_id, { status: p.status, modelVersion: p.model_version, generatedAt: p.generated_at });
    }
    return fixtures.map((f) => ({
      id: f.id,
      kickoffAt: f.kickoff_at,
      status: f.status,
      isPublished: f.is_published,
      leagueName: leagueName.get(f.league_id) ?? '—',
      home: teamName.get(f.home_team_id) ?? '—',
      away: teamName.get(f.away_team_id) ?? '—',
      result: result.get(f.id) ?? null,
      prediction: prediction.get(f.id) ?? null,
      lastSyncedAt: f.last_synced_at,
      detailsSyncedAt: f.details_synced_at,
    }));
  }

  async predictions(q: { status?: Tables['predictions']['Row']['status'] | undefined; limit: number; offset: number }): Promise<{ rows: AdminPredictionRow[]; total: number }> {
    let query = this.db
      .from('predictions')
      .select('id, fixture_id, status, model_version, generated_at, published_at, superseded_at, prob_home_win, prob_draw, prob_away_win, most_likely_home_goals, most_likely_away_goals', { count: 'exact' });
    if (q.status) query = query.eq('status', q.status);
    const { data, error, count } = await query.order('generated_at', { ascending: false }).range(q.offset, q.offset + q.limit - 1);
    if (error) fail('predictions query', error);
    if (data.length === 0) return { rows: [], total: count ?? 0 };

    const fixtureIds = [...new Set(data.map((p) => p.fixture_id))];
    const { data: fixtures, error: fError } = await this.db.from('fixtures').select('id, kickoff_at, home_team_id, away_team_id').in('id', fixtureIds);
    if (fError) fail('fixtures query', fError);
    const teamIds = [...new Set(fixtures.flatMap((f) => [f.home_team_id, f.away_team_id]))];
    const [{ data: teams, error: tError }, { data: evals, error: eError }] = await Promise.all([
      this.db.from('teams').select('id, name').in('id', teamIds),
      this.db.from('prediction_results').select('prediction_id, outcome_correct, brier_score').in('prediction_id', data.map((p) => p.id)),
    ]);
    if (tError) fail('teams query', tError);
    if (eError) fail('prediction_results query', eError);
    const teamName = new Map(teams.map((t) => [t.id, t.name]));
    const fixture = new Map(fixtures.map((f) => [f.id, f]));
    const evaluation = new Map(evals.map((e) => [e.prediction_id, { outcomeCorrect: e.outcome_correct, brier: Number(e.brier_score) }]));

    return {
      total: count ?? data.length,
      rows: data.map((p) => {
        const f = fixture.get(p.fixture_id);
        return {
          id: p.id,
          fixtureId: p.fixture_id,
          match: f ? `${teamName.get(f.home_team_id) ?? '?'} vs ${teamName.get(f.away_team_id) ?? '?'}` : p.fixture_id,
          kickoffAt: f?.kickoff_at ?? null,
          status: p.status,
          modelVersion: p.model_version,
          generatedAt: p.generated_at,
          publishedAt: p.published_at,
          supersededAt: p.superseded_at,
          probabilities: { home: Number(p.prob_home_win), draw: Number(p.prob_draw), away: Number(p.prob_away_win) },
          score: `${p.most_likely_home_goals}–${p.most_likely_away_goals}`,
          evaluation: evaluation.get(p.id) ?? null,
        };
      }),
    };
  }

  async apiUsage(days: number): Promise<{ day: string; requests: number }[]> {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const { data, error } = await this.db
      .from('api_request_usage')
      .select('window_start, request_count')
      .eq('provider', PRIMARY_PROVIDER)
      .eq('window_kind', 'day')
      .gte('window_start', since)
      .order('window_start', { ascending: false });
    if (error) fail('api_request_usage query', error);
    return data.map((r) => ({ day: r.window_start.slice(0, 10), requests: r.request_count }));
  }

  async activeLocks(): Promise<{ job: string; holder: string; until: string }[]> {
    const { data, error } = await this.db.from('job_locks').select('job_name, holder, locked_until').gt('locked_until', new Date().toISOString());
    if (error) fail('job_locks query', error);
    return data.map((l) => ({ job: l.job_name, holder: l.holder, until: l.locked_until }));
  }
}
