import type { OutcomeProbabilities, OverUnderLine, Scoreline } from './types';

export const OVER_UNDER_LINES = [0.5, 1.5, 2.5, 3.5, 4.5] as const;

type Matrix = readonly (readonly number[])[];

function forEachCell(matrix: Matrix, fn: (home: number, away: number, p: number) => void): void {
  matrix.forEach((row, home) => row.forEach((p, away) => fn(home, away, p)));
}

/** 1X2 from the matrix, re-normalised so the three values sum to 1. */
export function outcomeProbabilities(matrix: Matrix): OutcomeProbabilities {
  let home = 0;
  let draw = 0;
  let away = 0;
  forEachCell(matrix, (h, a, p) => {
    if (h > a) home += p;
    else if (h === a) draw += p;
    else away += p;
  });
  const total = home + draw + away;
  return { home: home / total, draw: draw / total, away: away / total };
}

export function overUnder(matrix: Matrix, line: number): OverUnderLine {
  if (Number.isInteger(line)) throw new RangeError('Over/Under lines must be half-goal lines (e.g. 2.5) to avoid pushes');
  let under = 0;
  let total = 0;
  forEachCell(matrix, (h, a, p) => {
    total += p;
    if (h + a < line) under += p;
  });
  under /= total;
  return { line, over: 1 - under, under };
}

/** Both teams score at least once. */
export function bothTeamsToScore(matrix: Matrix): { yes: number; no: number } {
  let yes = 0;
  let total = 0;
  forEachCell(matrix, (h, a, p) => {
    total += p;
    if (h > 0 && a > 0) yes += p;
  });
  yes /= total;
  return { yes, no: 1 - yes };
}

/**
 * Most probable exact scores, highest first.
 * Ties: fewer total goals first, then the lower home score.
 */
export function topScorelines(matrix: Matrix, count: number): Scoreline[] {
  const all: Scoreline[] = [];
  forEachCell(matrix, (home, away, probability) => all.push({ home, away, probability }));
  return all
    .sort((x, y) => y.probability - x.probability || x.home + x.away - (y.home + y.away) || x.home - y.home)
    .slice(0, count);
}
