import { describe, expect, it } from 'vitest';
import {
  brierScore,
  calibrationBuckets,
  logLoss,
  outcomeOf,
  predictedOutcome,
  rankedProbabilityScore,
} from '@/domain/predictions/evaluation/metrics';

const P = { home: 0.5, draw: 0.3, away: 0.2 };
const UNIFORM = { home: 1 / 3, draw: 1 / 3, away: 1 / 3 };

describe('evaluation metrics (worked examples)', () => {
  it('Brier: (0.5−1)² + 0.3² + 0.2² = 0.38', () => {
    expect(brierScore(P, 'home')).toBeCloseTo(0.38, 15);
    expect(brierScore(P, 'draw')).toBeCloseTo(0.25 + 0.49 + 0.04, 15);
    expect(brierScore(UNIFORM, 'away')).toBeCloseTo(2 / 3, 15);
    expect(brierScore({ home: 1, draw: 0, away: 0 }, 'home')).toBe(0);
    expect(brierScore({ home: 1, draw: 0, away: 0 }, 'away')).toBe(2);
  });

  it('log loss: −ln p(actual)', () => {
    expect(logLoss(P, 'home')).toBeCloseTo(Math.LN2, 15);
    expect(logLoss(P, 'away')).toBeCloseTo(-Math.log(0.2), 15);
    expect(logLoss(UNIFORM, 'draw')).toBeCloseTo(Math.log(3), 15);
    // A certain miss is capped instead of being infinite.
    expect(logLoss({ home: 1, draw: 0, away: 0 }, 'away')).toBeCloseTo(-Math.log(1e-15), 10);
  });

  it('RPS: ½[(0.5−1)² + (0.8−1)²] = 0.145 and rewards near misses', () => {
    expect(rankedProbabilityScore(P, 'home')).toBeCloseTo(0.145, 15);
    expect(rankedProbabilityScore(P, 'away')).toBeCloseTo((0.5 ** 2 + 0.8 ** 2) / 2, 15);
    // Predicting home when the result is a draw is penalised less than when it is an away win.
    const homeHeavy = { home: 0.8, draw: 0.1, away: 0.1 };
    expect(rankedProbabilityScore(homeHeavy, 'draw')).toBeLessThan(rankedProbabilityScore(homeHeavy, 'away'));
  });

  it('rejects distributions that do not sum to 1', () => {
    expect(() => brierScore({ home: 0.5, draw: 0.5, away: 0.5 }, 'home')).toThrow(RangeError);
    expect(() => logLoss({ home: -0.1, draw: 0.6, away: 0.5 }, 'home')).toThrow(RangeError);
  });

  it('derives outcomes', () => {
    expect(outcomeOf(2, 1)).toBe('home');
    expect(outcomeOf(1, 1)).toBe('draw');
    expect(outcomeOf(0, 3)).toBe('away');
    expect(predictedOutcome(P)).toBe('home');
    expect(predictedOutcome({ home: 0.3, draw: 0.3, away: 0.4 })).toBe('away');
    expect(predictedOutcome({ home: 0.35, draw: 0.35, away: 0.3 })).toBe('home');
  });

  it('builds calibration buckets', () => {
    const buckets = calibrationBuckets(
      [
        { probabilities: P, actual: 'home' },
        { probabilities: P, actual: 'away' },
      ],
      10,
    );
    const fifty = buckets[5]!;
    expect(fifty).toMatchObject({ count: 2, meanPredicted: 0.5, observedFrequency: 0.5 });
    expect(buckets[2]).toMatchObject({ count: 2, meanPredicted: 0.2, observedFrequency: 0.5 });
    expect(buckets[9]).toMatchObject({ count: 0, meanPredicted: null, observedFrequency: null });
  });
});
