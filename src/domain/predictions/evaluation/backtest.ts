/**
 * Walk-forward backtest.
 *
 * Matches in [from, to) are grouped by UTC kickoff date. For each date the model
 * is fitted only on matches that kicked off before 00:00 UTC that day, which is
 * what was knowable the night before. Then every match of the day is predicted
 * and scored against the actual result. No match ever sees its own result or
 * any later one.
 *
 * A base-rate baseline (home/draw/away frequencies in the same prior history,
 * add-one smoothed) is scored on the same matches, so the report shows whether
 * the model adds anything over "always predict the league average".
 */
import { MODEL_NAME, modelVersion, resolveConfig, type EngineConfig } from '../engine/config';
import { fitForDate, predictMatch } from '../engine/predict';
import type { HistoricalMatch, InsufficientDataCode, Outcome, OutcomeProbabilities } from '../engine/types';
import {
  brierScore,
  calibrationBuckets,
  logLoss,
  outcomeOf,
  predictedOutcome,
  rankedProbabilityScore,
  type CalibrationBucket,
} from './metrics';

const DAY_MS = 86_400_000;

export interface BacktestOptions {
  /** Inclusive start (ISO date or timestamp). */
  readonly from: string;
  /** Exclusive end. */
  readonly to: string;
  readonly config?: Partial<EngineConfig>;
}

export interface BacktestPrediction {
  readonly fixtureId: string;
  readonly kickoffAt: string;
  readonly homeTeamId: string;
  readonly awayTeamId: string;
  readonly probabilities: OutcomeProbabilities;
  readonly expectedGoals: { readonly home: number; readonly away: number };
  readonly predictedScore: { readonly home: number; readonly away: number };
  readonly actualScore: { readonly home: number; readonly away: number };
  readonly actualOutcome: Outcome;
  readonly brier: number;
  readonly logLoss: number;
  readonly rps: number;
  readonly outcomeCorrect: boolean;
  readonly exactScoreCorrect: boolean;
  /** −ln P(actual exact score), floored like log loss. */
  readonly exactScoreLogLoss: number;
  readonly baseline: OutcomeProbabilities;
}

export interface MetricSummary {
  readonly brier: number;
  readonly logLoss: number;
  readonly rps: number;
  readonly outcomeAccuracy: number;
}

export interface BacktestReport {
  readonly modelName: string;
  readonly modelVersion: string;
  readonly from: string;
  readonly to: string;
  readonly candidates: number;
  readonly evaluated: number;
  readonly skipped: number;
  readonly skippedByReason: Readonly<Partial<Record<InsufficientDataCode, number>>>;
  /** Null when nothing could be evaluated. */
  readonly metrics: (MetricSummary & {
    readonly exactScoreAccuracy: number;
    readonly exactScoreLogLoss: number;
    readonly goalsMeanAbsoluteError: number;
  }) | null;
  readonly baseline: MetricSummary | null;
  readonly calibration: readonly CalibrationBucket[];
  readonly predictions: readonly BacktestPrediction[];
}

function baseRate(history: readonly HistoricalMatch[], before: number): OutcomeProbabilities {
  const counts = { home: 1, draw: 1, away: 1 };
  for (const m of history) {
    if (Date.parse(m.kickoffAt) < before) counts[outcomeOf(m.homeGoals, m.awayGoals)]++;
  }
  const total = counts.home + counts.draw + counts.away;
  return { home: counts.home / total, draw: counts.draw / total, away: counts.away / total };
}

const mean = (values: readonly number[]) => values.reduce((s, v) => s + v, 0) / values.length;

function summarise(rows: readonly { probabilities: OutcomeProbabilities; actual: Outcome }[]): MetricSummary {
  return {
    brier: mean(rows.map((r) => brierScore(r.probabilities, r.actual))),
    logLoss: mean(rows.map((r) => logLoss(r.probabilities, r.actual))),
    rps: mean(rows.map((r) => rankedProbabilityScore(r.probabilities, r.actual))),
    outcomeAccuracy: mean(rows.map((r) => (predictedOutcome(r.probabilities) === r.actual ? 1 : 0))),
  };
}

export function runBacktest(history: readonly HistoricalMatch[], options: BacktestOptions): BacktestReport {
  const config = resolveConfig(options.config);
  const fromMs = Date.parse(options.from);
  const toMs = Date.parse(options.to);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs) || fromMs >= toMs) throw new RangeError('Backtest needs a valid from < to');

  const candidates = history
    .filter((m) => {
      const t = Date.parse(m.kickoffAt);
      return t >= fromMs && t < toMs;
    })
    .sort((a, b) => Date.parse(a.kickoffAt) - Date.parse(b.kickoffAt) || a.fixtureId.localeCompare(b.fixtureId));

  const byDay = new Map<number, HistoricalMatch[]>();
  for (const m of candidates) {
    const day = Math.floor(Date.parse(m.kickoffAt) / DAY_MS) * DAY_MS;
    const list = byDay.get(day);
    if (list) list.push(m);
    else byDay.set(day, [m]);
  }

  const predictions: BacktestPrediction[] = [];
  const skippedByReason: Partial<Record<InsufficientDataCode, number>> = {};
  let skipped = 0;

  for (const [day, matches] of byDay) {
    const asOf = new Date(day);
    const { fitted } = fitForDate(history, asOf, config);
    const baseline = baseRate(history, day);

    for (const m of matches) {
      const result = predictMatch(
        [],
        { fixtureId: m.fixtureId, kickoffAt: m.kickoffAt, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, neutralVenue: m.neutralVenue === true },
        { asOf, config, fitted },
      );
      if (!result.ok) {
        skipped++;
        for (const reason of result.reasons) skippedByReason[reason.code] = (skippedByReason[reason.code] ?? 0) + 1;
        continue;
      }

      const p = result.prediction;
      const actual = outcomeOf(m.homeGoals, m.awayGoals);
      const actualScoreP = p.scoreMatrix[m.homeGoals]?.[m.awayGoals] ?? 0;
      predictions.push({
        fixtureId: m.fixtureId,
        kickoffAt: m.kickoffAt,
        homeTeamId: m.homeTeamId,
        awayTeamId: m.awayTeamId,
        probabilities: p.probabilities,
        expectedGoals: p.expectedGoals,
        predictedScore: { home: p.mostLikelyScore.home, away: p.mostLikelyScore.away },
        actualScore: { home: m.homeGoals, away: m.awayGoals },
        actualOutcome: actual,
        brier: brierScore(p.probabilities, actual),
        logLoss: logLoss(p.probabilities, actual),
        rps: rankedProbabilityScore(p.probabilities, actual),
        outcomeCorrect: predictedOutcome(p.probabilities) === actual,
        exactScoreCorrect: p.mostLikelyScore.home === m.homeGoals && p.mostLikelyScore.away === m.awayGoals,
        exactScoreLogLoss: -Math.log(Math.max(actualScoreP, 1e-15)),
        baseline,
      });
    }
  }

  const evaluated = predictions.length;
  const modelRows = predictions.map((r) => ({ probabilities: r.probabilities, actual: r.actualOutcome }));

  return {
    modelName: MODEL_NAME,
    modelVersion: modelVersion(config),
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    candidates: candidates.length,
    evaluated,
    skipped,
    skippedByReason,
    metrics:
      evaluated === 0
        ? null
        : {
            ...summarise(modelRows),
            exactScoreAccuracy: mean(predictions.map((r) => (r.exactScoreCorrect ? 1 : 0))),
            exactScoreLogLoss: mean(predictions.map((r) => r.exactScoreLogLoss)),
            goalsMeanAbsoluteError: mean(
              predictions.map((r) => (Math.abs(r.expectedGoals.home - r.actualScore.home) + Math.abs(r.expectedGoals.away - r.actualScore.away)) / 2),
            ),
          },
    baseline: evaluated === 0 ? null : summarise(predictions.map((r) => ({ probabilities: r.baseline, actual: r.actualOutcome }))),
    calibration: calibrationBuckets(modelRows),
    predictions,
  };
}
