import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGINE_CONFIG, EngineConfigError, MODEL_NAME, modelVersion, resolveConfig } from '@/domain/predictions/engine/config';
import { predictMatch } from '@/domain/predictions/engine/predict';
import type { FixtureToPredict, HistoricalMatch, MatchPrediction, PredictionResult } from '@/domain/predictions/engine/types';
import { constantScoreLeague, generateLeague, SIX_TEAMS } from '../../support/synthetic-league';

const BALANCED = constantScoreLeague(8, 14, 2, 1);
const AS_OF = new Date(Date.parse(BALANCED.at(-1)!.kickoffAt) + 86_400_000);
const fixture = (overrides: Partial<FixtureToPredict> = {}): FixtureToPredict => ({
  fixtureId: 'next',
  kickoffAt: new Date(AS_OF.getTime() + 2 * 86_400_000).toISOString(),
  homeTeamId: 'T1',
  awayTeamId: 'T2',
  neutralVenue: false,
  ...overrides,
});

function ok(result: PredictionResult): MatchPrediction {
  if (!result.ok) throw new Error(`expected a prediction, got: ${result.reasons.map((r) => r.message).join('; ')}`);
  return result.prediction;
}

describe('predictMatch: known example (balanced league, every match 2-1)', () => {
  const p = ok(predictMatch(BALANCED, fixture(), { asOf: AS_OF }));

  it('expected goals equal the league averages exactly: λ = 2, μ = 1', () => {
    expect(p.expectedGoals.home).toBeCloseTo(2, 10);
    expect(p.expectedGoals.away).toBeCloseTo(1, 10);
  });

  it('1X2, Over/Under 2.5 and BTTS equal Poisson(2) × Poisson(1) (0..10, renormalised)', () => {
    expect(p.probabilities.home).toBeCloseTo(0.6056998712596813, 9);
    expect(p.probabilities.draw).toBeCloseTo(0.21171384505523888, 9);
    expect(p.probabilities.away).toBeCloseTo(0.18258628368508004, 9);
    expect(p.overUnder25.under).toBeCloseTo(0.42319360136635026, 9);
    expect(p.btts.yes).toBeCloseTo(0.5465716300040266, 9);
  });

  it('identifies the (four-way tied) most likely scores', () => {
    // P(1;2) = P(2;2), so 1-0, 2-0, 1-1 and 2-1 all equal 0.0995741… (before renormalisation).
    const top4 = p.topScores.slice(0, 4);
    expect(top4.map((s) => `${s.home}-${s.away}`).sort()).toEqual(['1-0', '1-1', '2-0', '2-1']);
    for (const s of top4) expect(s.probability).toBeCloseTo(0.0995741367357279 / 0.9999916817279484, 10);
    expect(p.mostLikelyScore).toEqual(p.topScores[0]);
  });

  it('normalises every distribution', () => {
    const { home, draw, away } = p.probabilities;
    expect(home + draw + away).toBeCloseTo(1, 14);
    expect(p.scoreMatrix.flat().reduce((s, v) => s + v, 0)).toBeCloseTo(1, 12);
    for (const line of p.overUnder) expect(line.over + line.under).toBeCloseTo(1, 14);
    expect(p.btts.yes + p.btts.no).toBeCloseTo(1, 14);
    expect(p.overUnder.map((l) => l.line)).toEqual([0.5, 1.5, 2.5, 3.5, 4.5]);
    // Over probabilities decrease as the line rises.
    const overs = p.overUnder.map((l) => l.over);
    expect([...overs].sort((a, b) => b - a)).toEqual(overs);
  });

  it('explains the prediction with factors whose logs sum to ln(expected goals)', () => {
    for (const side of ['home', 'away'] as const) {
      const sum = p.explanation.factors.filter((f) => f.side === side).reduce((s, f) => s + f.logContribution, 0);
      expect(sum).toBeCloseTo(Math.log(p.expectedGoals[side]), 12);
    }
    const homeAdv = p.explanation.factors.find((f) => f.key === 'home_advantage' && f.side === 'home')!;
    expect(homeAdv.multiplier).toBeCloseTo(Math.SQRT2, 12);
    expect(p.explanation.league.homeAdvantageRatio).toBe(2);
    expect(p.explanation.summary[0]).toBe('Expected goals: home 2.00 – 1.00 away.');
    expect(p.explanation.summary.join(' ')).toContain('home advantage ×2.00');
  });

  it('reports missing xG instead of inventing it', () => {
    expect(p.explanation.league.xgCoverage).toBe(0);
    expect(p.explanation.home.form.xgForPerGame).toBeNull();
    expect(p.explanation.warnings).toContain('No provider xG in the history window: strengths use goals only.');
  });

  it('stamps the model name and a config-derived version', () => {
    expect(p.modelName).toBe(MODEL_NAME);
    expect(p.modelVersion).toMatch(/^1\.0\.0\+[0-9a-f]{8}$/);
    expect(p.modelVersion).toBe(modelVersion(resolveConfig()));
    expect(modelVersion(resolveConfig({ formWeight: 0.2 }))).not.toBe(p.modelVersion);
    expect(p.asOf).toBe(AS_OF.toISOString());
  });

  it('is immutable', () => {
    expect(Object.isFrozen(p)).toBe(true);
    expect(Object.isFrozen(p.probabilities)).toBe(true);
    expect(Object.isFrozen(p.scoreMatrix[0])).toBe(true);
    expect(Object.isFrozen(p.explanation.factors[0])).toBe(true);
    expect(() => {
      (p.probabilities as { home: number }).home = 0.99;
    }).toThrow(TypeError);
    expect(() => {
      (p.scoreMatrix[0] as number[])[0] = 1;
    }).toThrow(TypeError);
  });

  it('is deterministic', () => {
    expect(ok(predictMatch(BALANCED, fixture(), { asOf: AS_OF }))).toEqual(p);
  });
});

describe('predictMatch: venue and opponent effects', () => {
  it('removes home advantage at a neutral venue: λ = μ = √(2·1)', () => {
    const p = ok(predictMatch(BALANCED, fixture({ neutralVenue: true }), { asOf: AS_OF }));
    expect(p.expectedGoals.home).toBeCloseTo(Math.SQRT2, 10);
    expect(p.expectedGoals.away).toBeCloseTo(Math.SQRT2, 10);
    expect(p.probabilities.home).toBeCloseTo(0.374330734884386, 9);
    expect(p.probabilities.home).toBeCloseTo(p.probabilities.away, 12);
  });

  it('favours the stronger team, and more so at home', () => {
    const history = generateLeague({ teams: SIX_TEAMS, seasons: 3, startDate: '2023-08-01', avgHomeGoals: 1.5, avgAwayGoals: 1.15, seed: 7 });
    const asOf = new Date(Date.parse(history.at(-1)!.kickoffAt) + 86_400_000);
    const kickoffAt = new Date(asOf.getTime() + 86_400_000).toISOString();
    const strongHome = ok(predictMatch(history, { fixtureId: 'a', kickoffAt, homeTeamId: 'STRONG', awayTeamId: 'WEAK', neutralVenue: false }, { asOf }));
    const strongAway = ok(predictMatch(history, { fixtureId: 'b', kickoffAt, homeTeamId: 'WEAK', awayTeamId: 'STRONG', neutralVenue: false }, { asOf }));

    expect(strongHome.probabilities.home).toBeGreaterThan(0.65);
    expect(strongHome.expectedGoals.home).toBeGreaterThan(strongHome.expectedGoals.away * 2);
    expect(strongHome.probabilities.home).toBeGreaterThan(strongAway.probabilities.away);
  });

  it('clamps extreme expected goals and says so', () => {
    const p = ok(predictMatch(BALANCED, fixture(), { asOf: AS_OF, config: { maxExpectedGoals: 1.5 } }));
    expect(p.expectedGoals.home).toBe(1.5);
    expect(p.diagnostics.lambdaClamped).toBe(true);
    expect(p.explanation.warnings.some((w) => w.includes('clamped'))).toBe(true);
  });
});

describe('predictMatch: minimum sample requirements', () => {
  it('refuses to predict with too little league history and lists every unmet rule', () => {
    const tiny = BALANCED.slice(0, 12);
    const result = predictMatch(tiny, fixture(), { asOf: AS_OF });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const codes = result.reasons.map((r) => r.code);
    expect(codes).toContain('league_sample_too_small');
    expect(codes).toContain('home_team_sample_too_small');
    expect(result.reasons.find((r) => r.code === 'league_sample_too_small')).toMatchObject({ required: 40, actual: 12 });
  });

  it('refuses a team with no history (e.g. newly promoted) instead of assuming average', () => {
    const result = predictMatch(BALANCED, fixture({ homeTeamId: 'NEWCOMER' }), { asOf: AS_OF });
    expect(result).toMatchObject({ ok: false, reasons: [{ code: 'home_team_sample_too_small', actual: 0, required: 6 }] });
  });

  it('rejects a team playing itself', () => {
    expect(predictMatch(BALANCED, fixture({ awayTeamId: 'T1' }), { asOf: AS_OF })).toMatchObject({ ok: false, reasons: [{ code: 'same_team' }] });
  });

  it('never predicts using information from after kickoff', () => {
    const kickoffAt = new Date(AS_OF.getTime() - 3_600_000).toISOString();
    expect(() => predictMatch(BALANCED, fixture({ kickoffAt }), { asOf: AS_OF })).toThrow('after kickoff');
  });

  it('ignores matches played after the prediction time', () => {
    const future: HistoricalMatch = { ...BALANCED[0]!, fixtureId: 'future', kickoffAt: new Date(AS_OF.getTime() + 3_600_000).toISOString(), homeGoals: 9, awayGoals: 0 };
    const withFuture = ok(predictMatch([...BALANCED, future], fixture(), { asOf: AS_OF }));
    expect(withFuture.expectedGoals.home).toBeCloseTo(2, 10);
  });
});

describe('engine configuration', () => {
  it('validates parameters', () => {
    expect(() => resolveConfig({ formWindow: 4 })).toThrow(EngineConfigError);
    expect(() => resolveConfig({ formWindow: 11 })).toThrow('formWindow');
    expect(() => resolveConfig({ minFormMatches: 7, formWindow: 6 })).toThrow('minFormMatches');
    expect(() => resolveConfig({ xgWeight: 1.5 })).toThrow('xgWeight');
    expect(() => resolveConfig({ minLeagueMatches: 3 })).toThrow('minLeagueMatches');
  });

  it('defaults are frozen', () => {
    expect(Object.isFrozen(DEFAULT_ENGINE_CONFIG)).toBe(true);
    expect(resolveConfig()).toEqual(DEFAULT_ENGINE_CONFIG);
  });
});
