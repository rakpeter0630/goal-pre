import { describe, expect, it } from 'vitest';
import { runBacktest } from '@/domain/predictions/evaluation/backtest';
import type { HistoricalMatch } from '@/domain/predictions/engine/types';
import { generateLeague, SIX_TEAMS } from '../../support/synthetic-league';

const HISTORY = generateLeague({ teams: SIX_TEAMS, seasons: 4, startDate: '2021-08-01', avgHomeGoals: 1.5, avgAwayGoals: 1.15, seed: 2026 });
const firstKickoff = Date.parse(HISTORY[0]!.kickoffAt);
const lastKickoff = Date.parse(HISTORY.at(-1)!.kickoffAt);
const FROM = HISTORY[0]!.kickoffAt;
const TO = new Date(lastKickoff + 86_400_000).toISOString();

const report = runBacktest(HISTORY, { from: FROM, to: TO });
const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length;

describe('runBacktest', () => {
  it('accounts for every candidate match', () => {
    expect(report.candidates).toBe(HISTORY.length);
    expect(report.evaluated + report.skipped).toBe(report.candidates);
    // The first weeks have too little history and must be skipped, not guessed.
    expect(report.skipped).toBeGreaterThan(0);
    expect(report.skippedByReason.league_sample_too_small).toBeGreaterThan(0);
    expect(report.predictions[0]!.kickoffAt > HISTORY[0]!.kickoffAt).toBe(true);
  });

  it('aggregates Brier, log loss, RPS and exact-score accuracy as means of per-match values', () => {
    const m = report.metrics!;
    expect(m.brier).toBeCloseTo(mean(report.predictions.map((p) => p.brier)), 12);
    expect(m.logLoss).toBeCloseTo(mean(report.predictions.map((p) => p.logLoss)), 12);
    expect(m.rps).toBeCloseTo(mean(report.predictions.map((p) => p.rps)), 12);
    expect(m.exactScoreAccuracy).toBeCloseTo(mean(report.predictions.map((p) => (p.exactScoreCorrect ? 1 : 0))), 12);
    expect(m.outcomeAccuracy).toBeCloseTo(mean(report.predictions.map((p) => (p.outcomeCorrect ? 1 : 0))), 12);
    expect(m.brier).toBeGreaterThan(0);
    expect(m.brier).toBeLessThan(2);
    expect(m.exactScoreAccuracy).toBeGreaterThanOrEqual(0);
    expect(m.exactScoreAccuracy).toBeLessThanOrEqual(1);
  });

  it('beats the base-rate baseline on a league with real strength differences', () => {
    expect(report.metrics!.brier).toBeLessThan(report.baseline!.brier);
    expect(report.metrics!.logLoss).toBeLessThan(report.baseline!.logLoss);
    expect(report.metrics!.rps).toBeLessThan(report.baseline!.rps);
  });

  it('never uses results from the same day or later (no look-ahead)', () => {
    // Change every result from a cut-off day onwards, including other matches that same day.
    const cutoffDay = Math.floor(Date.parse(report.predictions[40]!.kickoffAt) / 86_400_000) * 86_400_000;
    const tampered: HistoricalMatch[] = HISTORY.map((m) =>
      Date.parse(m.kickoffAt) >= cutoffDay ? { ...m, homeGoals: 7, awayGoals: 0, homeXg: null, awayXg: null } : m,
    );
    const other = runBacktest(tampered, { from: FROM, to: TO });

    const before = (r: typeof report) => r.predictions.filter((p) => Date.parse(p.kickoffAt) < cutoffDay + 86_400_000);
    const original = before(report);
    expect(original.length).toBeGreaterThan(40);
    expect(before(other).map((p) => p.probabilities)).toEqual(original.map((p) => p.probabilities));
  });

  it('records model version and period', () => {
    expect(report.modelVersion).toMatch(/^1\.0\.0\+/);
    expect(report.from).toBe(new Date(firstKickoff).toISOString());
  });

  it('builds calibration data covering every evaluated outcome probability', () => {
    expect(report.calibration.reduce((s, b) => s + b.count, 0)).toBe(report.evaluated * 3);
  });

  it('returns null metrics instead of zeros when nothing can be evaluated', () => {
    const empty = runBacktest(HISTORY.slice(0, 10), { from: FROM, to: TO });
    expect(empty.evaluated).toBe(0);
    expect(empty.metrics).toBeNull();
    expect(empty.baseline).toBeNull();
  });

  it('validates the period', () => {
    expect(() => runBacktest(HISTORY, { from: TO, to: FROM })).toThrow(RangeError);
  });
});
