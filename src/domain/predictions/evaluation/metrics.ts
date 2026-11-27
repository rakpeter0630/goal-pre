/**
 * Scoring rules for probabilistic match forecasts. Lower is better for all
 * error metrics.
 *
 *   Brier (multi-class)  Σ_k (p_k − o_k)²                       range 0..2
 *   Log loss             −ln p(actual outcome)                  range 0..∞
 *   RPS                  ½ Σ_{k=1}^{2} (Σ_{j≤k} (p_j − o_j))²   range 0..1, uses H < D < A ordering
 */
import type { Outcome, OutcomeProbabilities } from '../engine/types';

/** Probabilities are floored at this value inside log loss so a confident miss stays finite. */
export const LOG_LOSS_EPSILON = 1e-15;

const ORDER: readonly Outcome[] = ['home', 'draw', 'away'];

export function outcomeOf(homeGoals: number, awayGoals: number): Outcome {
  if (homeGoals > awayGoals) return 'home';
  if (homeGoals < awayGoals) return 'away';
  return 'draw';
}

function assertDistribution(p: OutcomeProbabilities): void {
  const values = [p.home, p.draw, p.away];
  if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 1)) throw new RangeError('probabilities must be in [0, 1]');
  const sum = values.reduce((s, v) => s + v, 0);
  if (Math.abs(sum - 1) > 1e-6) throw new RangeError(`probabilities must sum to 1 (got ${sum})`);
}

export function brierScore(p: OutcomeProbabilities, actual: Outcome): number {
  assertDistribution(p);
  return ORDER.reduce((sum, k) => sum + (p[k] - (k === actual ? 1 : 0)) ** 2, 0);
}

export function logLoss(p: OutcomeProbabilities, actual: Outcome, epsilon = LOG_LOSS_EPSILON): number {
  assertDistribution(p);
  return -Math.log(Math.max(p[actual], epsilon));
}

export function rankedProbabilityScore(p: OutcomeProbabilities, actual: Outcome): number {
  assertDistribution(p);
  let cumulativeP = 0;
  let cumulativeO = 0;
  let sum = 0;
  for (let i = 0; i < ORDER.length - 1; i++) {
    const k = ORDER[i] as Outcome;
    cumulativeP += p[k];
    cumulativeO += k === actual ? 1 : 0;
    sum += (cumulativeP - cumulativeO) ** 2;
  }
  return sum / (ORDER.length - 1);
}

/** Outcome with the highest probability (ties: home, then draw). */
export function predictedOutcome(p: OutcomeProbabilities): Outcome {
  if (p.home >= p.draw && p.home >= p.away) return 'home';
  if (p.draw >= p.away) return 'draw';
  return 'away';
}

export interface CalibrationBucket {
  readonly lower: number;
  readonly upper: number;
  readonly count: number;
  readonly meanPredicted: number | null;
  readonly observedFrequency: number | null;
}

/**
 * Reliability diagram data: every (outcome, probability) pair is put in a bucket by
 * predicted probability and compared with how often that outcome happened.
 */
export function calibrationBuckets(
  samples: readonly { readonly probabilities: OutcomeProbabilities; readonly actual: Outcome }[],
  bucketCount = 10,
): CalibrationBucket[] {
  const sums = Array.from({ length: bucketCount }, () => ({ count: 0, predicted: 0, hits: 0 }));
  for (const { probabilities, actual } of samples) {
    for (const k of ORDER) {
      const p = probabilities[k];
      const index = Math.min(bucketCount - 1, Math.floor(p * bucketCount));
      const bucket = sums[index];
      if (!bucket) continue;
      bucket.count++;
      bucket.predicted += p;
      bucket.hits += k === actual ? 1 : 0;
    }
  }
  return sums.map((b, i) => ({
    lower: i / bucketCount,
    upper: (i + 1) / bucketCount,
    count: b.count,
    meanPredicted: b.count > 0 ? b.predicted / b.count : null,
    observedFrequency: b.count > 0 ? b.hits / b.count : null,
  }));
}
