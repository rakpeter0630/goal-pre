import { poissonPmf } from './poisson';

/**
 * Dixon–Coles (1997) low-score dependence correction τ(x, y).
 * With rho = 0 it is 1 everywhere, giving independent Poisson.
 */
export function dixonColesTau(homeGoals: number, awayGoals: number, lambdaHome: number, lambdaAway: number, rho: number): number {
  if (homeGoals === 0 && awayGoals === 0) return 1 - lambdaHome * lambdaAway * rho;
  if (homeGoals === 0 && awayGoals === 1) return 1 + lambdaHome * rho;
  if (homeGoals === 1 && awayGoals === 0) return 1 + lambdaAway * rho;
  if (homeGoals === 1 && awayGoals === 1) return 1 - rho;
  return 1;
}

export interface ScoreMatrix {
  /** cells[h][a], normalised to sum to exactly 1 (up to floating point). */
  readonly cells: number[][];
  /** Mass outside 0..maxGoals (plus any τ adjustment) before normalisation. */
  readonly truncatedMass: number;
}

/**
 * Joint scoreline probabilities for 0..maxGoals goals per side.
 *
 * The raw matrix misses the tail beyond maxGoals (tiny for realistic λ) and,
 * with rho ≠ 0, τ changes the total slightly. Dividing by the total makes the
 * probabilities sum to 1 again.
 */
export function buildScoreMatrix(lambdaHome: number, lambdaAway: number, maxGoals: number, rho = 0): ScoreMatrix {
  const homePmf = Array.from({ length: maxGoals + 1 }, (_, k) => poissonPmf(k, lambdaHome));
  const awayPmf = Array.from({ length: maxGoals + 1 }, (_, k) => poissonPmf(k, lambdaAway));

  const cells: number[][] = [];
  let total = 0;
  for (let h = 0; h <= maxGoals; h++) {
    const row: number[] = [];
    for (let a = 0; a <= maxGoals; a++) {
      const tau = dixonColesTau(h, a, lambdaHome, lambdaAway, rho);
      if (tau < 0) throw new RangeError(`rho=${rho} gives a negative probability at ${h}-${a}`);
      const p = (homePmf[h] ?? 0) * (awayPmf[a] ?? 0) * tau;
      row.push(p);
      total += p;
    }
    cells.push(row);
  }

  for (const row of cells) {
    for (let a = 0; a < row.length; a++) row[a] = (row[a] ?? 0) / total;
  }
  return { cells, truncatedMass: Math.abs(1 - total) };
}
