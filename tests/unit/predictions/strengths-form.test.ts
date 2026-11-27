import { describe, expect, it } from 'vitest';
import { resolveConfig } from '@/domain/predictions/engine/config';
import { analyseForm } from '@/domain/predictions/engine/form';
import {
  computeLeagueParameters,
  fitStrengths,
  goalSignal,
  prepareHistory,
  shrunkRate,
  timeDecayWeight,
} from '@/domain/predictions/engine/strengths';
import type { HistoricalMatch } from '@/domain/predictions/engine/types';
import { constantScoreLeague, generateLeague, SIX_TEAMS } from '../../support/synthetic-league';

const AFTER = (matches: readonly HistoricalMatch[]) => new Date(Date.parse(matches.at(-1)!.kickoffAt) + 86_400_000);

function fit(history: readonly HistoricalMatch[], overrides = {}) {
  const config = resolveConfig(overrides);
  const asOf = AFTER(history);
  return { fitted: fitStrengths(prepareHistory(history, asOf, config).matches, config), config };
}

describe('building blocks', () => {
  it('Gamma–Poisson shrinkage: (observed + k·m) / (expected + k)', () => {
    expect(shrunkRate(10, 8, 4)).toBeCloseTo(14 / 12, 15);
    expect(shrunkRate(10, 8, 6, 1.2)).toBeCloseTo((10 + 7.2) / 14, 15);
    expect(shrunkRate(10, 8, 0)).toBeCloseTo(1.25, 15); // no prior: raw ratio
    expect(shrunkRate(0, 0, 4)).toBe(1); // no evidence: prior mean
    expect(shrunkRate(0, 0, 0, 0.9)).toBe(0.9);
  });

  it('time decay halves every half-life', () => {
    expect(timeDecayWeight(0, 180)).toBe(1);
    expect(timeDecayWeight(180, 180)).toBeCloseTo(0.5, 15);
    expect(timeDecayWeight(360, 180)).toBeCloseTo(0.25, 15);
  });

  it('blends xG only when the provider supplied it', () => {
    expect(goalSignal(2, 1, 0.4)).toEqual({ value: 1.6, usedXg: true });
    expect(goalSignal(2, null, 0.4)).toEqual({ value: 2, usedXg: false });
    expect(goalSignal(2, Number.NaN, 0.4)).toEqual({ value: 2, usedXg: false });
    expect(goalSignal(2, 1, 0)).toEqual({ value: 2, usedXg: false });
  });

  it('uses only matches strictly before the prediction time and within the lookback', () => {
    const history = constantScoreLeague(8, 14, 2, 1);
    const config = resolveConfig({ lookbackDays: 30 });
    const asOf = new Date(history[20]!.kickoffAt); // a match day
    const { matches } = prepareHistory(history, asOf, config);
    expect(matches.every((m) => Date.parse(m.match.kickoffAt) < asOf.getTime())).toBe(true);
    expect(matches.every((m) => asOf.getTime() - Date.parse(m.match.kickoffAt) <= 30 * 86_400_000)).toBe(true);
    expect(matches.length).toBe(16); // 4 rounds × 4 matches in the 30 days before
  });

  it('rejects invalid matches instead of repairing them', () => {
    const base = constantScoreLeague(8, 2, 1, 0);
    const bad: HistoricalMatch[] = [
      { ...base[0]!, fixtureId: 'neg', homeGoals: -1 },
      { ...base[0]!, fixtureId: 'frac', awayGoals: 1.5 },
      { ...base[0]!, fixtureId: 'self', awayTeamId: base[0]!.homeTeamId },
    ];
    const { matches, invalid } = prepareHistory([...base, ...bad], AFTER(base), resolveConfig());
    expect(invalid).toBe(3);
    expect(matches).toHaveLength(base.length);
  });
});

describe('league baseline and strengths', () => {
  it('a balanced league (every match 2-1) gives μ_home = 2, μ_away = 1 and all strengths exactly 1', () => {
    const { fitted } = fit(constantScoreLeague(8, 14, 2, 1));
    expect(fitted.league.avgHomeGoals).toBeCloseTo(2, 12);
    expect(fitted.league.avgAwayGoals).toBeCloseTo(1, 12);
    expect(fitted.converged).toBe(true);
    for (const r of fitted.teams.values()) {
      for (const v of [r.attack, r.defence, r.homeAttack, r.homeDefence, r.awayAttack, r.awayDefence]) expect(v).toBeCloseTo(1, 10);
    }
  });

  it('weights recent matches more (time decay) in the league baseline', () => {
    const old = constantScoreLeague(8, 7, 3, 0, '2025-01-01');
    const recent = constantScoreLeague(8, 7, 1, 1, '2025-06-01').map((m) => ({ ...m, fixtureId: `r-${m.fixtureId}` }));
    const config = resolveConfig({ timeDecayHalfLifeDays: 30 });
    const prepared = prepareHistory([...old, ...recent], AFTER(recent), config).matches;
    const league = computeLeagueParameters(prepared);
    // Unweighted mean home goals would be 2.0; recent 1-1 matches dominate.
    expect(league.avgHomeGoals).toBeLessThan(1.2);
  });

  it('adjusts for opponent strength: same raw scoring rate, tougher opponents → higher attack', () => {
    // All neutral so venue effects cancel. X only meets tight-defence D; Y only meets leaky S.
    // D vs S establishes that D defends well and S defends badly.
    const matches: HistoricalMatch[] = [];
    let t = Date.parse('2025-08-01T15:00:00Z');
    const add = (home: string, away: string, hg: number, ag: number) => {
      matches.push({ fixtureId: `f${matches.length}`, kickoffAt: new Date((t += 86_400_000)).toISOString(), homeTeamId: home, awayTeamId: away, homeGoals: hg, awayGoals: ag, homeXg: null, awayXg: null, neutralVenue: true });
    };
    for (let i = 0; i < 8; i++) {
      add('X', 'D', 1, 1);
      add('Y', 'S', 1, 1);
      add('D', 'S', 3, 0);
    }
    const { fitted } = fit(matches, { minVenueMatches: 1 });
    const x = fitted.teams.get('X')!;
    const y = fitted.teams.get('Y')!;
    expect(x.rawAttack).toBeCloseTo(y.rawAttack!, 12);
    expect(x.attack).toBeGreaterThan(y.attack * 1.2);
    expect(fitted.teams.get('D')!.defence).toBeLessThan(fitted.teams.get('S')!.defence);
  });

  it('shrinks venue-specific strengths and falls back to overall below the venue minimum', () => {
    const history = constantScoreLeague(8, 14, 2, 1);
    const { fitted } = fit(history, { minVenueMatches: 8 }); // each team has 7 home / 7 away
    const r = fitted.teams.get('T1')!;
    expect(r.usedVenueSpecific).toEqual({ home: false, away: false });
    expect(r.homeAttack).toBe(r.attack);
    expect(r.awayDefence).toBe(r.defence);
  });

  it('recovers known strengths from simulated data (λ within 12%)', () => {
    const history = generateLeague({ teams: SIX_TEAMS, seasons: 8, startDate: '2018-08-01', avgHomeGoals: 1.5, avgAwayGoals: 1.15, seed: 42 });
    const { fitted } = fit(history, { lookbackDays: 10_000, timeDecayHalfLifeDays: 100_000, strengthPriorWeight: 1, venuePriorWeight: 1000 });

    const lambda = (home: string, away: string) =>
      fitted.league.avgHomeGoals * fitted.teams.get(home)!.homeAttack * fitted.teams.get(away)!.awayDefence;
    const truth = (home: string, away: string) => {
      const h = SIX_TEAMS.find((t) => t.id === home)!;
      const a = SIX_TEAMS.find((t) => t.id === away)!;
      return 1.5 * h.attack * a.defence;
    };
    for (const [home, away] of [['STRONG', 'WEAK'], ['WEAK', 'STRONG'], ['MID1', 'GOOD'], ['POOR', 'MID2']] as const) {
      expect(Math.abs(lambda(home, away) / truth(home, away) - 1)).toBeLessThan(0.12);
    }

    const byAttack = [...fitted.teams.entries()].sort((a, b) => b[1].attack - a[1].attack).map(([id]) => id);
    expect(byAttack[0]).toBe('STRONG');
    expect(byAttack.at(-1)).toBe('WEAK');
  });
});

describe('recent form', () => {
  // T is home in every listed match; results newest last.
  function formHistory(scores: readonly [number, number][]): HistoricalMatch[] {
    const base = constantScoreLeague(8, 14, 1, 1);
    let t = Date.parse(base.at(-1)!.kickoffAt);
    const extra = scores.map(([hg, ag], i) => ({
      fixtureId: `form${i}`,
      kickoffAt: new Date((t += 86_400_000)).toISOString(),
      homeTeamId: 'T1',
      awayTeamId: `T${(i % 7) + 2}`,
      homeGoals: hg,
      awayGoals: ag,
      homeXg: i % 2 === 0 ? 1.5 : null,
      awayXg: i % 2 === 0 ? 0.5 : null,
    }));
    return [...base, ...extra];
  }

  it('summarises the last N matches, most recent first', () => {
    const history = formHistory([[3, 0], [1, 0], [2, 2], [0, 1], [2, 1], [1, 1]]);
    const { fitted, config } = fit(history, { formWindow: 6 });
    const form = analyseForm('T1', fitted, config);
    expect(form.sequence).toBe('DWLDWW');
    expect(form.points).toBe(1 + 3 + 0 + 1 + 3 + 3);
    expect(form.pointsPerGame).toBeCloseTo(11 / 6, 4);
    expect(form.goalsForPerGame).toBeCloseTo(9 / 6, 4);
    expect(form.goalsAgainstPerGame).toBeCloseTo(5 / 6, 4);
    // xG exists for 3 of the 6 matches: averaged over those only, never filled in.
    expect(form.xgMatches).toBe(3);
    expect(form.xgForPerGame).toBe(1.5);
    expect(form.sufficient).toBe(true);
  });

  it('applies a factor > 1 when a team outscores the model expectation, < 1 when it falls short', () => {
    const hot = fit(formHistory([[4, 0], [3, 0], [4, 1], [3, 0], [4, 0], [3, 1]]), { xgWeight: 0 });
    const cold = fit(formHistory([[0, 2], [0, 1], [0, 3], [0, 1], [0, 2], [0, 1]]), { xgWeight: 0 });
    expect(analyseForm('T1', hot.fitted, hot.config).attackFactor).toBeGreaterThan(1);
    expect(analyseForm('T1', cold.fitted, cold.config).attackFactor).toBeLessThan(1);
    expect(analyseForm('T1', cold.fitted, cold.config).defenceFactor).toBeGreaterThan(1);
  });

  it('is exactly neutral (factor 1) when a team performs exactly as expected', () => {
    const { fitted, config } = fit(constantScoreLeague(8, 14, 2, 1));
    const form = analyseForm('T3', fitted, config);
    expect(form.attackPerformanceRatio).toBeCloseTo(1, 10);
    expect(form.attackFactor).toBeCloseTo(1, 10);
    expect(form.defenceFactor).toBeCloseTo(1, 10);
  });

  it('does not apply form below the minimum sample', () => {
    const history = constantScoreLeague(8, 3, 2, 1); // 3 matches per team
    const { fitted, config } = fit(history, { minFormMatches: 5 });
    const form = analyseForm('T1', fitted, config);
    expect(form).toMatchObject({ matches: 3, sufficient: false, attackFactor: 1, defenceFactor: 1, attackPerformanceRatio: null });
    expect(form.xgForPerGame).toBeNull();
  });
});
