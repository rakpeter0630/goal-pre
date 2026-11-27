import 'server-only';

import type { EvaluationRecord, FixtureToReconcile, JobLock, PredictionJobsRepository, UpcomingFixtureForPrediction } from '@/application/ports/prediction-jobs';
import type { ServiceSupabaseClient } from './service-client';

const CHUNK = 150;
const SCORE_LOOKUP_CONCURRENCY = 8;

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function fail(what: string, error: { message: string }): never {
  throw new Error(`${what} failed: ${error.message}`);
}

/** Service-role repository for the prediction jobs (server-side only). */
export class SupabasePredictionJobsRepository implements PredictionJobsRepository {
  constructor(private readonly db: ServiceSupabaseClient) {}

  async upcomingFixtures(query: { from: string; to: string; modelName: string }): Promise<readonly UpcomingFixtureForPrediction[]> {
    const { data: fixtures, error } = await this.db
      .from('fixtures')
      .select('id, kickoff_at')
      .eq('status', 'scheduled')
      .gte('kickoff_at', query.from)
      .lt('kickoff_at', query.to)
      .order('kickoff_at')
      .limit(1000);
    if (error) fail('upcoming fixtures query', error);
    if (fixtures.length === 0) return [];

    const published = new Map<string, { predictionId: string; modelVersion: string; generatedAt: string }>();
    for (const part of chunks(fixtures.map((f) => f.id))) {
      const { data, error: pError } = await this.db
        .from('predictions')
        .select('id, fixture_id, model_version, generated_at')
        .in('fixture_id', part)
        .eq('model_name', query.modelName)
        .eq('status', 'published');
      if (pError) fail('published predictions query', pError);
      for (const p of data) published.set(p.fixture_id, { predictionId: p.id, modelVersion: p.model_version, generatedAt: p.generated_at });
    }
    return fixtures.map((f) => ({ fixtureId: f.id, kickoffAt: f.kickoff_at, published: published.get(f.id) ?? null }));
  }

  async deleteStaleDrafts(olderThan: string): Promise<number> {
    // The lifecycle trigger only allows deleting drafts; scorelines cascade.
    const { data, error } = await this.db.from('predictions').delete().eq('status', 'draft').lt('created_at', olderThan).select('id');
    if (error) fail('stale draft cleanup', error);
    return data.length;
  }

  async fixturesToReconcile(query: { since: string; limit: number }): Promise<readonly FixtureToReconcile[]> {
    const { data: fixtures, error } = await this.db
      .from('fixtures')
      .select('id')
      .eq('status', 'finished')
      .gte('kickoff_at', query.since)
      .order('kickoff_at', { ascending: false })
      .limit(Math.min(query.limit, 1000));
    if (error) fail('finished fixtures query', error);
    const ids = fixtures.map((f) => f.id);

    const results = new Map<string, { homeGoals: number; awayGoals: number; updatedAt: string }>();
    const predictions = new Map<string, FixtureToReconcile['prediction']>();
    for (const part of chunks(ids)) {
      const [{ data: r, error: rError }, { data: p, error: pError }] = await Promise.all([
        this.db.from('match_results').select('fixture_id, home_goals, away_goals, updated_at').in('fixture_id', part).eq('is_final', true),
        this.db
          .from('predictions')
          .select('id, fixture_id, prob_home_win, prob_draw, prob_away_win, most_likely_home_goals, most_likely_away_goals, expected_goals_home, expected_goals_away')
          .in('fixture_id', part)
          .eq('status', 'published'),
      ]);
      if (rError) fail('match_results query', rError);
      if (pError) fail('predictions query', pError);
      for (const row of r) results.set(row.fixture_id, { homeGoals: row.home_goals, awayGoals: row.away_goals, updatedAt: row.updated_at });
      for (const row of p) {
        predictions.set(row.fixture_id, {
          id: row.id,
          probHome: Number(row.prob_home_win),
          probDraw: Number(row.prob_draw),
          probAway: Number(row.prob_away_win),
          scoreHome: row.most_likely_home_goals,
          scoreAway: row.most_likely_away_goals,
          expectedGoalsHome: Number(row.expected_goals_home),
          expectedGoalsAway: Number(row.expected_goals_away),
        });
      }
    }

    const candidates = ids.flatMap((id) => {
      const result = results.get(id);
      const prediction = predictions.get(id);
      return result && prediction ? [{ fixtureId: id, result, prediction }] : [];
    });

    const evaluated = new Map<string, string>();
    for (const part of chunks(candidates.map((c) => c.prediction.id))) {
      const { data, error: eError } = await this.db.from('prediction_results').select('prediction_id, evaluated_at').in('prediction_id', part);
      if (eError) fail('prediction_results query', eError);
      for (const e of data) evaluated.set(e.prediction_id, e.evaluated_at);
    }

    // Evaluate new predictions, and re-evaluate when the result was corrected after the last evaluation.
    const todo = candidates.filter((c) => {
      const at = evaluated.get(c.prediction.id);
      return !at || Date.parse(at) < Date.parse(c.result.updatedAt);
    });

    const out: FixtureToReconcile[] = [];
    for (let i = 0; i < todo.length; i += SCORE_LOOKUP_CONCURRENCY) {
      const batch = todo.slice(i, i + SCORE_LOOKUP_CONCURRENCY);
      const probabilities = await Promise.all(
        batch.map(async (c) => {
          const { data, error: sError } = await this.db
            .from('prediction_scores')
            .select('probability')
            .eq('prediction_id', c.prediction.id)
            .eq('home_goals', c.result.homeGoals)
            .eq('away_goals', c.result.awayGoals)
            .maybeSingle();
          if (sError) fail('prediction_scores query', sError);
          return data ? Number(data.probability) : 0;
        }),
      );
      batch.forEach((c, j) => out.push({ ...c, actualScoreProbability: probabilities[j] ?? 0, evaluatedAt: evaluated.get(c.prediction.id) ?? null }));
    }
    return out;
  }

  async upsertEvaluations(rows: readonly EvaluationRecord[]): Promise<{ inserted: number; updated: number }> {
    let inserted = 0;
    let updated = 0;
    for (const part of chunks(rows)) {
      const { data, error } = await this.db
        .from('prediction_results')
        .upsert(
          part.map((r) => ({
            prediction_id: r.predictionId,
            fixture_id: r.fixtureId,
            predicted_outcome: r.predictedOutcome,
            predicted_home_goals: r.predictedHomeGoals,
            predicted_away_goals: r.predictedAwayGoals,
            actual_home_goals: r.actualHomeGoals,
            actual_away_goals: r.actualAwayGoals,
            prob_actual_outcome: Number(r.probActualOutcome.toFixed(6)),
            prob_actual_score: Number(r.probActualScore.toFixed(8)),
            brier_score: Number(r.brierScore.toFixed(6)),
            log_loss: Number(r.logLoss.toFixed(6)),
            ranked_probability_score: Number(r.rankedProbabilityScore.toFixed(6)),
            goals_abs_error: Number(r.goalsAbsError.toFixed(3)),
            evaluated_at: r.evaluatedAt,
          })),
          { onConflict: 'prediction_id' },
        )
        .select('created_at, updated_at');
      if (error) fail('prediction_results upsert', error);
      for (const row of data) {
        if (row.created_at === row.updated_at) inserted++;
        else updated++;
      }
    }
    return { inserted, updated };
  }
}

export class SupabaseJobLock implements JobLock {
  constructor(private readonly db: ServiceSupabaseClient) {}

  async acquire(jobName: string, holder: string, ttlSeconds: number): Promise<boolean> {
    const { data, error } = await this.db.rpc('acquire_job_lock', { p_job_name: jobName, p_holder: holder, p_ttl_seconds: ttlSeconds });
    if (error) fail('acquire_job_lock', error);
    return data === true;
  }

  async release(jobName: string, holder: string): Promise<void> {
    const { error } = await this.db.rpc('release_job_lock', { p_job_name: jobName, p_holder: holder });
    if (error) fail('release_job_lock', error);
  }
}
