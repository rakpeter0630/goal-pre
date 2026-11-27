/**
 * Maps an engine prediction to what is stored in `predictions` and
 * `prediction_scores`. Rounding keeps distributions summing to exactly 1 at
 * the stored precision.
 */
import type { MatchPrediction } from '@/domain/predictions/engine/types';

export interface PredictionScoreRecord {
  readonly homeGoals: number;
  readonly awayGoals: number;
  readonly probability: number;
  readonly rank: number;
}

export interface PredictionDraftRecord {
  readonly fixtureId: string;
  readonly modelName: string;
  readonly modelVersion: string;
  readonly expectedGoalsHome: number;
  readonly expectedGoalsAway: number;
  readonly probHomeWin: number;
  readonly probDraw: number;
  readonly probAwayWin: number;
  readonly mostLikelyHomeGoals: number;
  readonly mostLikelyAwayGoals: number;
  readonly probOver25: number;
  readonly probBtts: number;
  readonly markets: Readonly<Record<string, unknown>>;
  readonly analysis: Readonly<Record<string, unknown>>;
  readonly modelInputs: Readonly<Record<string, unknown>>;
  readonly generatedAt: string;
  readonly scores: readonly PredictionScoreRecord[];
}

/**
 * Rounds values to `decimals` places with the largest-remainder method, so the
 * rounded values sum to exactly round(sum). For a probability distribution
 * that is exactly 1.
 */
export function roundDistribution(values: readonly number[], decimals: number): number[] {
  const unit = 10 ** decimals;
  const scaled = values.map((v) => v * unit);
  const floors = scaled.map(Math.floor);
  const target = Math.round(scaled.reduce((s, v) => s + v, 0));
  let remaining = target - floors.reduce((s, v) => s + v, 0);

  const order = scaled
    .map((v, i) => ({ i, fraction: v - Math.floor(v) }))
    .sort((a, b) => b.fraction - a.fraction || a.i - b.i);
  for (const { i } of order) {
    if (remaining <= 0) break;
    floors[i] = (floors[i] ?? 0) + 1;
    remaining--;
  }
  return floors.map((v) => v / unit);
}

const roundTo = (value: number, decimals: number) => Math.round(value * 10 ** decimals) / 10 ** decimals;

/** Scorelines below this probability round to 0 at 8 decimals and are not stored. */
const MIN_STORED_SCORE_PROBABILITY = 5e-9;

export function toPredictionDraftRecord(prediction: MatchPrediction): PredictionDraftRecord {
  const p = prediction.probabilities;
  const [home, draw, away] = roundDistribution([p.home, p.draw, p.away], 6) as [number, number, number];

  const cells = prediction.scoreMatrix.flatMap((row, h) => row.map((probability, a) => ({ homeGoals: h, awayGoals: a, probability })));
  const rounded = roundDistribution(cells.map((c) => c.probability), 8);
  const scores = cells
    .map((c, i) => ({ ...c, probability: rounded[i] ?? 0 }))
    .filter((c) => c.probability >= MIN_STORED_SCORE_PROBABILITY)
    .sort((x, y) => y.probability - x.probability || x.homeGoals + x.awayGoals - (y.homeGoals + y.awayGoals) || x.homeGoals - y.homeGoals)
    .map((c, i) => ({ ...c, rank: i + 1 }));

  return {
    fixtureId: prediction.fixture.fixtureId,
    modelName: prediction.modelName,
    modelVersion: prediction.modelVersion,
    expectedGoalsHome: roundTo(prediction.expectedGoals.home, 3),
    expectedGoalsAway: roundTo(prediction.expectedGoals.away, 3),
    probHomeWin: home,
    probDraw: draw,
    probAwayWin: away,
    mostLikelyHomeGoals: prediction.mostLikelyScore.home,
    mostLikelyAwayGoals: prediction.mostLikelyScore.away,
    probOver25: roundTo(prediction.overUnder25.over, 6),
    probBtts: roundTo(prediction.btts.yes, 6),
    markets: {
      overUnder: prediction.overUnder.map((l) => ({ line: l.line, over: roundTo(l.over, 6), under: roundTo(l.under, 6) })),
      btts: { yes: roundTo(prediction.btts.yes, 6), no: roundTo(prediction.btts.no, 6) },
      doubleChance: {
        homeOrDraw: roundTo(p.home + p.draw, 6),
        homeOrAway: roundTo(p.home + p.away, 6),
        drawOrAway: roundTo(p.draw + p.away, 6),
      },
    },
    analysis: {
      summary: prediction.explanation.summary,
      factors: prediction.explanation.factors,
      warnings: prediction.explanation.warnings,
      league: prediction.explanation.league,
      home: prediction.explanation.home,
      away: prediction.explanation.away,
      topScores: prediction.topScores,
    },
    modelInputs: {
      asOf: prediction.asOf,
      expectedGoalsUnrounded: prediction.expectedGoals,
      diagnostics: prediction.diagnostics,
    },
    generatedAt: prediction.asOf,
    scores,
  };
}
