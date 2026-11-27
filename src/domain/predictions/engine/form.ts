/**
 * Recent form over the last N (5–10) matches.
 *
 * Reported: results sequence, points, goals and (when available) xG per game.
 * Applied: how much a team out- or under-performed the strength model in those
 * matches, given who it played:
 *     ratio  = Σ observed goal signal ÷ Σ model-expected goals
 *     factor = ((observed + k) / (expected + k)) ^ formWeight
 * With fewer than `minFormMatches` recent matches the factor is 1 and the
 * shortfall is reported, not hidden.
 */
import type { EngineConfig } from './config';
import { ratingAt, venueBase, type Appearance, type FittedStrengths } from './strengths';
import type { TeamFormSummary } from './types';

const round = (value: number, digits = 4) => Number(value.toFixed(digits));

function resultLetter(a: Appearance): 'W' | 'D' | 'L' {
  if (a.goalsFor > a.goalsAgainst) return 'W';
  if (a.goalsFor === a.goalsAgainst) return 'D';
  return 'L';
}

function average(values: readonly number[]): number | null {
  return values.length > 0 ? values.reduce((s, v) => s + v, 0) / values.length : null;
}

export function analyseForm(teamId: string, fitted: FittedStrengths, config: EngineConfig): TeamFormSummary {
  // Appearances are stored newest first (prepareHistory sorts descending).
  const recent = (fitted.appearances.get(teamId) ?? []).slice(0, config.formWindow);
  const n = recent.length;
  const letters = recent.map(resultLetter);
  const points = letters.reduce((s, l) => s + (l === 'W' ? 3 : l === 'D' ? 1 : 0), 0);

  const xgFor = recent.flatMap((a) => (a.xgFor === null ? [] : [a.xgFor]));
  const xgAgainst = recent.flatMap((a) => (a.xgAgainst === null ? [] : [a.xgAgainst]));

  const base = {
    matches: n,
    windowSize: config.formWindow,
    sequence: letters.join(''),
    points,
    pointsPerGame: n > 0 ? round(points / n) : null,
    goalsForPerGame: n > 0 ? round(recent.reduce((s, a) => s + a.goalsFor, 0) / n) : null,
    goalsAgainstPerGame: n > 0 ? round(recent.reduce((s, a) => s + a.goalsAgainst, 0) / n) : null,
    xgForPerGame: xgFor.length > 0 ? round(average(xgFor) ?? 0) : null,
    xgAgainstPerGame: xgAgainst.length > 0 ? round(average(xgAgainst) ?? 0) : null,
    xgMatches: Math.min(xgFor.length, xgAgainst.length),
  };

  if (n < config.minFormMatches) {
    return { ...base, attackPerformanceRatio: null, defencePerformanceRatio: null, attackFactor: 1, defenceFactor: 1, sufficient: false };
  }

  const team = fitted.teams.get(teamId);
  let observedFor = 0;
  let expectedFor = 0;
  let observedAgainst = 0;
  let expectedAgainst = 0;

  for (const a of recent) {
    const opponent = fitted.teams.get(a.opponent);
    if (!team || !opponent) continue;
    const own = ratingAt(team, a.venue);
    const opp = ratingAt(opponent, a.opponentVenue);
    observedFor += a.scoredSignal;
    expectedFor += venueBase(fitted.league, a.venue) * own.attack * opp.defence;
    observedAgainst += a.concededSignal;
    expectedAgainst += venueBase(fitted.league, a.opponentVenue) * opp.attack * own.defence;
  }

  const k = config.formPriorWeight;
  const factor = (observed: number, expected: number) => ((observed + k) / (expected + k)) ** config.formWeight;

  return {
    ...base,
    attackPerformanceRatio: expectedFor > 0 ? round(observedFor / expectedFor) : null,
    defencePerformanceRatio: expectedAgainst > 0 ? round(observedAgainst / expectedAgainst) : null,
    attackFactor: factor(observedFor, expectedFor),
    defenceFactor: factor(observedAgainst, expectedAgainst),
    sufficient: true,
  };
}
