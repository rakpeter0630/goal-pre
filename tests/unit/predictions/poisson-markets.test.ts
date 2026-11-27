/**
 * Known closed-form results:
 *   Poisson pmf      P(k; λ) = e^{-λ} λ^k / k!
 *   Draw, λ=μ=1      Σ P(k;1)² = e^{-2} I₀(2) ≈ 0.3085083
 *   Under 2.5        total ~ Poisson(λ+μ):  e^{-T}(1 + T + T²/2)
 *   BTTS             (1 − e^{-λ})(1 − e^{-μ})
 * Reference values were computed independently with an untruncated series.
 */
import { describe, expect, it } from 'vitest';
import { bothTeamsToScore, outcomeProbabilities, overUnder, topScorelines } from '@/domain/predictions/engine/markets';
import { lnFactorial, poissonCdf, poissonPmf } from '@/domain/predictions/engine/poisson';
import { buildScoreMatrix, dixonColesTau } from '@/domain/predictions/engine/score-matrix';

const sumMatrix = (m: readonly (readonly number[])[]) => m.flat().reduce((s, v) => s + v, 0);

describe('Poisson distribution', () => {
  it('matches known pmf values', () => {
    expect(poissonPmf(0, 1)).toBeCloseTo(Math.exp(-1), 15);
    expect(poissonPmf(1, 1)).toBeCloseTo(0.36787944117144233, 15);
    expect(poissonPmf(2, 1)).toBeCloseTo(0.18393972058572117, 15);
    expect(poissonPmf(3, 2.5)).toBeCloseTo(0.21376301724973645, 14);
  });

  it('handles λ = 0 and rejects invalid input', () => {
    expect(poissonPmf(0, 0)).toBe(1);
    expect(poissonPmf(2, 0)).toBe(0);
    expect(() => poissonPmf(-1, 1)).toThrow(RangeError);
    expect(() => poissonPmf(1.5, 1)).toThrow(RangeError);
    expect(() => poissonPmf(1, -0.1)).toThrow(RangeError);
    expect(() => poissonPmf(1, Number.NaN)).toThrow(RangeError);
  });

  it('computes ln k! exactly for small k and stays finite for large k', () => {
    expect(lnFactorial(0)).toBe(0);
    expect(lnFactorial(5)).toBeCloseTo(Math.log(120), 12);
    expect(Number.isFinite(lnFactorial(200))).toBe(true);
    expect(poissonPmf(150, 140)).toBeGreaterThan(0);
  });

  it('cdf of Poisson(2.6) at 2 equals e^{-T}(1+T+T²/2)', () => {
    expect(poissonCdf(2, 2.6)).toBeCloseTo(Math.exp(-2.6) * (1 + 2.6 + 2.6 ** 2 / 2), 14);
  });

  it('pmf sums to 1', () => {
    let total = 0;
    for (let k = 0; k < 60; k++) total += poissonPmf(k, 3.2);
    expect(total).toBeCloseTo(1, 12);
  });
});

describe('score matrix', () => {
  it('is the product of independent Poisson marginals (before the tiny tail renormalisation)', () => {
    const { cells, truncatedMass } = buildScoreMatrix(1.5, 1.1, 10);
    expect(truncatedMass).toBeCloseTo(5.779268751338051e-7, 12);
    const scale = 1 - truncatedMass;
    expect(cells[0]![0]! * scale).toBeCloseTo(0.07427357821433386, 12);
    expect(cells[1]![0]! * scale).toBeCloseTo(0.1114103673215008, 12);
    expect(cells[1]![1]! * scale).toBeCloseTo(0.12255140405365089, 12);
  });

  it('is normalised to sum to 1, even for large λ where the tail is big', () => {
    for (const [lh, la] of [[0.2, 0.1], [1.5, 1.1], [4.5, 4.0]] as const) {
      const { cells } = buildScoreMatrix(lh, la, 10);
      expect(sumMatrix(cells)).toBeCloseTo(1, 12);
    }
    // Tail beyond 10 goals for λ = 4.5 is ≈ 0.95%: material, which is why the matrix is renormalised.
    expect(buildScoreMatrix(4.5, 4.0, 10).truncatedMass).toBeGreaterThan(0.009);
  });

  it('applies the Dixon–Coles τ correction only to low scores and renormalises', () => {
    expect(dixonColesTau(0, 0, 1.5, 1.1, 0.1)).toBeCloseTo(1 - 1.5 * 1.1 * 0.1, 15);
    expect(dixonColesTau(0, 1, 1.5, 1.1, 0.1)).toBeCloseTo(1 + 1.5 * 0.1, 15);
    expect(dixonColesTau(1, 0, 1.5, 1.1, 0.1)).toBeCloseTo(1 + 1.1 * 0.1, 15);
    expect(dixonColesTau(1, 1, 1.5, 1.1, 0.1)).toBeCloseTo(0.9, 15);
    expect(dixonColesTau(2, 1, 1.5, 1.1, 0.1)).toBe(1);

    const independent = buildScoreMatrix(1.5, 1.1, 10, 0).cells;
    const corrected = buildScoreMatrix(1.5, 1.1, 10, -0.1).cells;
    expect(sumMatrix(corrected)).toBeCloseTo(1, 12);
    // Negative rho raises 0-0 and 1-1 (more draws), as in Dixon & Coles (1997).
    expect(corrected[0]![0]!).toBeGreaterThan(independent[0]![0]!);
    expect(corrected[1]![1]!).toBeGreaterThan(independent[1]![1]!);
  });

  it('rejects a rho that would make probabilities negative', () => {
    expect(() => buildScoreMatrix(4, 4, 10, 0.2)).toThrow(RangeError);
  });
});

describe('markets from the matrix', () => {
  it('λ = μ = 1 gives draw = e^{-2} I₀(2) and symmetric win probabilities', () => {
    const p = outcomeProbabilities(buildScoreMatrix(1, 1, 15).cells);
    expect(p.draw).toBeCloseTo(0.30850832255367105, 10);
    expect(p.home).toBeCloseTo(0.34574583872316444, 10);
    expect(p.away).toBeCloseTo(p.home, 12);
    expect(p.home + p.draw + p.away).toBeCloseTo(1, 14);
  });

  it('matches untruncated 1X2 for λ=1.5, μ=1.1 to 1e-6', () => {
    const p = outcomeProbabilities(buildScoreMatrix(1.5, 1.1, 10).cells);
    expect(p.home).toBeCloseTo(0.4642441857867903, 6);
    expect(p.draw).toBeCloseTo(0.25766721477605053, 6);
    expect(p.away).toBeCloseTo(0.2780885994371588, 6);
  });

  it('Over/Under 2.5 matches the Poisson(λ+μ) closed form', () => {
    const line = overUnder(buildScoreMatrix(1.5, 1.1, 12).cells, 2.5);
    // The matrix is cut off at 12 goals and renormalised, which shifts values by ~1e-9.
    expect(line.under).toBeCloseTo(0.5184295759360505, 7);
    expect(line.over + line.under).toBe(1);
    expect(() => overUnder(buildScoreMatrix(1, 1, 10).cells, 2)).toThrow(RangeError);
  });

  it('BTTS matches (1 − e^{-λ})(1 − e^{-μ})', () => {
    const btts = bothTeamsToScore(buildScoreMatrix(1.5, 1.1, 12).cells);
    expect(btts.yes).toBeCloseTo(0.5182723343678246, 7);
    expect(btts.yes + btts.no).toBe(1);
  });

  it('ranks the most probable exact scores', () => {
    const top = topScorelines(buildScoreMatrix(1.5, 1.1, 10).cells, 3);
    expect(top.map((s) => `${s.home}-${s.away}`)).toEqual(['1-1', '1-0', '2-1']);
    expect(top[0]!.probability).toBeGreaterThan(top[1]!.probability);
  });

  it('breaks exact ties by fewer goals, then lower home score', () => {
    const matrix = [
      [0.25, 0.25],
      [0.25, 0.25],
    ];
    expect(topScorelines(matrix, 4).map((s) => `${s.home}-${s.away}`)).toEqual(['0-0', '0-1', '1-0', '1-1']);
  });
});
