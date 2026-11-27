import 'server-only';

import type {
  FixtureForPrediction,
  MatchHistoryRepository,
  PredictionRepository,
} from '@/application/ports/prediction-repositories';
import type { PredictionDraftRecord } from '@/application/predictions/prediction-record';
import type { HistoricalMatch } from '@/domain/predictions/engine/types';
import type { ServiceSupabaseClient } from './service-client';

const ID_CHUNK = 200;

function chunk<T>(items: readonly T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export class SupabaseMatchHistoryRepository implements MatchHistoryRepository {
  constructor(private readonly db: ServiceSupabaseClient) {}

  async getFixture(fixtureId: string): Promise<FixtureForPrediction | null> {
    const { data, error } = await this.db
      .from('fixtures')
      .select('id, league_id, kickoff_at, home_team_id, away_team_id, is_neutral_venue, status')
      .eq('id', fixtureId)
      .maybeSingle();
    if (error) throw new Error(`fixture lookup failed: ${error.message}`);
    if (!data) return null;
    return {
      id: data.id,
      leagueId: data.league_id,
      kickoffAt: data.kickoff_at,
      homeTeamId: data.home_team_id,
      awayTeamId: data.away_team_id,
      neutralVenue: data.is_neutral_venue,
      status: data.status,
    };
  }

  async getCompletedMatches(query: { leagueId: string; since: string; before: string }): Promise<readonly HistoricalMatch[]> {
    const { data: fixtures, error } = await this.db
      .from('fixtures')
      .select('id, kickoff_at, home_team_id, away_team_id, is_neutral_venue')
      .eq('league_id', query.leagueId)
      .eq('status', 'finished')
      .gte('kickoff_at', query.since)
      .lt('kickoff_at', query.before)
      .order('kickoff_at');
    if (error) throw new Error(`history fixtures query failed: ${error.message}`);
    if (fixtures.length === 0) return [];

    const results = new Map<string, { home: number; away: number }>();
    const xg = new Map<string, number | null>(); // key `${fixtureId}:${teamId}`

    for (const ids of chunk(fixtures.map((f) => f.id))) {
      const { data: rows, error: resultsError } = await this.db
        .from('match_results')
        .select('fixture_id, home_goals, away_goals')
        .in('fixture_id', ids)
        .eq('is_final', true);
      if (resultsError) throw new Error(`match_results query failed: ${resultsError.message}`);
      for (const r of rows) results.set(r.fixture_id, { home: r.home_goals, away: r.away_goals });

      const { data: stats, error: statsError } = await this.db
        .from('team_match_stats')
        .select('fixture_id, team_id, expected_goals')
        .in('fixture_id', ids);
      if (statsError) throw new Error(`team_match_stats query failed: ${statsError.message}`);
      for (const s of stats) xg.set(`${s.fixture_id}:${s.team_id}`, s.expected_goals === null ? null : Number(s.expected_goals));
    }

    // Fixtures without a final result are left out rather than guessed.
    return fixtures.flatMap((f) => {
      const result = results.get(f.id);
      if (!result) return [];
      return [
        {
          fixtureId: f.id,
          kickoffAt: f.kickoff_at,
          homeTeamId: f.home_team_id,
          awayTeamId: f.away_team_id,
          homeGoals: result.home,
          awayGoals: result.away,
          homeXg: xg.get(`${f.id}:${f.home_team_id}`) ?? null,
          awayXg: xg.get(`${f.id}:${f.away_team_id}`) ?? null,
          neutralVenue: f.is_neutral_venue,
        },
      ];
    });
  }
}

export class SupabasePredictionRepository implements PredictionRepository {
  constructor(private readonly db: ServiceSupabaseClient) {}

  async createDraft(draft: PredictionDraftRecord, createdBy: string | null): Promise<string> {
    const { data, error } = await this.db
      .from('predictions')
      .insert({
        fixture_id: draft.fixtureId,
        model_name: draft.modelName,
        model_version: draft.modelVersion,
        expected_goals_home: draft.expectedGoalsHome,
        expected_goals_away: draft.expectedGoalsAway,
        prob_home_win: draft.probHomeWin,
        prob_draw: draft.probDraw,
        prob_away_win: draft.probAwayWin,
        most_likely_home_goals: draft.mostLikelyHomeGoals,
        most_likely_away_goals: draft.mostLikelyAwayGoals,
        prob_over_2_5: draft.probOver25,
        prob_btts: draft.probBtts,
        markets: draft.markets,
        analysis: draft.analysis,
        model_inputs: draft.modelInputs,
        generated_at: draft.generatedAt,
        created_by: createdBy,
      })
      .select('id')
      .single();
    if (error) throw new Error(`prediction insert failed: ${error.message}`);

    for (const part of chunk(draft.scores)) {
      const { error: scoresError } = await this.db.from('prediction_scores').insert(
        part.map((s) => ({
          prediction_id: data.id,
          home_goals: s.homeGoals,
          away_goals: s.awayGoals,
          probability: s.probability,
          rank: s.rank,
        })),
      );
      if (scoresError) {
        // Drafts may be deleted, so a half-written draft is cleaned up.
        await this.db.from('predictions').delete().eq('id', data.id);
        throw new Error(`prediction_scores insert failed: ${scoresError.message}`);
      }
    }
    return data.id;
  }

  async publish(predictionId: string): Promise<void> {
    // Atomically supersedes the previous published prediction for the fixture (see migration 0005).
    const { error } = await this.db.rpc('publish_prediction', { p_prediction_id: predictionId });
    if (error) throw new Error(`publish_prediction failed: ${error.message}`);
  }
}
