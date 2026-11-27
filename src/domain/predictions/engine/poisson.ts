/** Poisson distribution helpers, computed in log space for numerical stability. */

const LN_FACTORIALS: number[] = [0];

export function lnFactorial(k: number): number {
  if (!Number.isInteger(k) || k < 0) throw new RangeError(`lnFactorial requires a non-negative integer, got ${k}`);
  for (let i = LN_FACTORIALS.length; i <= k; i++) {
    LN_FACTORIALS.push((LN_FACTORIALS[i - 1] ?? 0) + Math.log(i));
  }
  return LN_FACTORIALS[k] ?? 0;
}

/** P(X = k) for X ~ Poisson(lambda). */
export function poissonPmf(k: number, lambda: number): number {
  if (!Number.isInteger(k) || k < 0) throw new RangeError(`k must be a non-negative integer, got ${k}`);
  if (!Number.isFinite(lambda) || lambda < 0) throw new RangeError(`lambda must be finite and ≥ 0, got ${lambda}`);
  if (lambda === 0) return k === 0 ? 1 : 0;
  return Math.exp(k * Math.log(lambda) - lambda - lnFactorial(k));
}

/** P(X ≤ k). */
export function poissonCdf(k: number, lambda: number): number {
  let sum = 0;
  for (let i = 0; i <= k; i++) sum += poissonPmf(i, lambda);
  return Math.min(1, sum);
}
