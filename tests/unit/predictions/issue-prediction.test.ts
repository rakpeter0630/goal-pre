import { describe, expect, it } from 'vitest';
import type { FixtureForPrediction, MatchHistoryRepository, PredictionRepository } from '@/application/ports/prediction-repositories';
import { IssuePrediction } from '@/application/predictions/issue-prediction';
import { roundDistribution, toPredictionDraftRecord, type PredictionDraftRecord } from '@/application/predictions/prediction-record';
import { predictMatch } from '@/domain/predictions/engine/predict';
import type { HistoricalMatch } from '@/domain/predictions/engine/types';
import { constantScoreLeague, generateLeague, SIX_TEAMS } from '../../support/synthetic-league';

describe('roundDistribution', () => {
  it('rounds so the parts still sum exactly to the total', () => {
    const thirds = roundDistribution([1 / 3, 1 / 3, 1 / 3], 6);
    expect(thirds).toEqual([0.333334, 0.333333, 0.333333]);
    expect(thirds.reduce((s, v) => s + Math.round(v * 1e6), 0)).toBe(1_000_000);
    expect(roundDistribution([0.6056998712, 0.2117138451, 0.1825862837], 6)).toEqual([0.6057, 0.211714, 0.182586]);
  });
});

const HISTORY = generateLeague({ teams: SIX_TEAMS, seasons: 2, startDate: '2024-08-01', avgHomeGoals: 1.5, avgAwayGoals: 1.15, seed: 11 });
const NOW = new Date(Date.parse(HISTORY.at(-1)!.kickoffAt) + 86_400_000);
const KICKOFF = new Date(NOW.getTime() + 2 * 86_400_000).toISOString();

describe('toPredictionDraftRecord', () => {
  const result = predictMatch(HISTORY, { fixtureId: 'fx', kickoffAt: KICKOFF, homeTeamId: 'GOOD', awayTeamId: 'POOR', neutralVenue: false }, { asOf: NOW });
  if (!result.ok) throw new Error('expected prediction');
  const record = toPredictionDraftRecord(result.prediction);

  it('stores 1X2 at 6 decimals summing to exactly 1 (database check < 0.0001)', () => {
    const micro = [record.probHomeWin, record.probDraw, record.probAwayWin].map((v) => Math.round(v * 1e6));
    expect(micro.reduce((s, v) => s + v, 0)).toBe(1_000_000);
    expect(record.expectedGoalsHome).toBe(Number(result.prediction.expectedGoals.home.toFixed(3)));
  });

  it('stores every non-negligible scoreline separately, ranked, totalling ≤ 1', () => {
    const total = record.scores.reduce((s, c) => s + Math.round(c.probability * 1e8), 0);
    expect(total).toBeLessThanOrEqual(100_000_000);
    expect(total).toBeGreaterThan(99_999_000);
    expect(record.scores.map((s) => s.rank)).toEqual(record.scores.map((_, i) => i + 1));
    expect(record.scores[0]).toMatchObject({ homeGoals: record.mostLikelyHomeGoals, awayGoals: record.mostLikelyAwayGoals, rank: 1 });
    expect(new Set(record.scores.map((s) => `${s.homeGoals}-${s.awayGoals}`)).size).toBe(record.scores.length);
  });

  it('carries the model identity and the explanation', () => {
    expect(record.modelName).toBe('goalpredict-poisson');
    expect(record.modelName).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/); // database CHECK on model_name
    expect(record.modelVersion.length).toBeLessThanOrEqual(40);
    expect(record.analysis['summary']).toEqual(result.prediction.explanation.summary);
  });
});

class FakeHistory implements MatchHistoryRepository {
  constructor(private readonly fixture: FixtureForPrediction | null, private readonly matches: readonly HistoricalMatch[]) {}
  queries: { since: string; before: string }[] = [];
  async getFixture() {
    return this.fixture;
  }
  async getCompletedMatches(query: { leagueId: string; since: string; before: string }) {
    this.queries.push(query);
    return this.matches;
  }
}

class FakePredictions implements PredictionRepository {
  drafts: PredictionDraftRecord[] = [];
  published: string[] = [];
  async createDraft(draft: PredictionDraftRecord) {
    this.drafts.push(draft);
    return `pred-${this.drafts.length}`;
  }
  async publish(id: string) {
    this.published.push(id);
  }
}

const upcoming = (overrides: Partial<FixtureForPrediction> = {}): FixtureForPrediction => ({
  id: 'fx',
  leagueId: 'league',
  kickoffAt: KICKOFF,
  homeTeamId: 'STRONG',
  awayTeamId: 'MID1',
  neutralVenue: false,
  status: 'scheduled',
  ...overrides,
});

describe('IssuePrediction', () => {
  it('creates a draft with its scorelines, then publishes it', async () => {
    const history = new FakeHistory(upcoming(), HISTORY);
    const predictions = new FakePredictions();
    const result = await new IssuePrediction({ history, predictions, clock: () => NOW }).execute({ fixtureId: 'fx', createdBy: 'admin-1' });

    expect(result).toMatchObject({ status: 'issued', predictionId: 'pred-1', published: true });
    expect(predictions.drafts).toHaveLength(1);
    expect(predictions.drafts[0]!.scores.length).toBeGreaterThan(20);
    expect(predictions.published).toEqual(['pred-1']);
    expect(history.queries[0]!.before).toBe(NOW.toISOString());
  });

  it('can leave the prediction as an unpublished draft', async () => {
    const predictions = new FakePredictions();
    await new IssuePrediction({ history: new FakeHistory(upcoming(), HISTORY), predictions, clock: () => NOW }).execute({ fixtureId: 'fx', publish: false });
    expect(predictions.drafts).toHaveLength(1);
    expect(predictions.published).toEqual([]);
  });

  it('writes nothing when the sample requirements are not met', async () => {
    const predictions = new FakePredictions();
    const result = await new IssuePrediction({ history: new FakeHistory(upcoming(), constantScoreLeague(8, 2, 1, 1)), predictions, clock: () => NOW }).execute({ fixtureId: 'fx' });
    expect(result.status).toBe('insufficient_data');
    expect(predictions.drafts).toEqual([]);
  });

  it('rejects fixtures that have started, are not scheduled or do not exist', async () => {
    const predictions = new FakePredictions();
    const run = (fixture: FixtureForPrediction | null) =>
      new IssuePrediction({ history: new FakeHistory(fixture, HISTORY), predictions, clock: () => NOW }).execute({ fixtureId: 'fx' });

    await expect(run(upcoming({ kickoffAt: new Date(NOW.getTime() - 60_000).toISOString() }))).resolves.toEqual({ status: 'rejected', reason: 'already_started' });
    await expect(run(upcoming({ status: 'postponed' }))).resolves.toEqual({ status: 'rejected', reason: 'not_scheduled' });
    await expect(run(null)).resolves.toEqual({ status: 'rejected', reason: 'fixture_not_found' });
    expect(predictions.drafts).toEqual([]);
  });
});
