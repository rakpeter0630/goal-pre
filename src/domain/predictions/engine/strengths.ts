/**
 * Team strength estimation.
 *
 * Model: expected goals for team i against team j
 *     E[goals_i] = base(side) × attack_i × defence_j
 * where base is the league-average goals for that side (home or away), attack
 * > 1 means scoring more than average and defence > 1 means conceding more.
 *
 * Strengths are estimated jointly, so a team that faced strong defences gets
 * credit for it (opponent adjustment). Each update is the posterior mean of a
 * Poisson rate under a Gamma prior:
 *     strength = (Σ w·observed + k·m) / (Σ w·expected + k)
 * which pulls small samples towards a prior mean m: league average (1) for
 * overall strengths, and the team's overall strength for venue-specific ones.
 * Weights w decay exponentially with match age.
 */
import type { EngineConfig } from './config';
import type { HistoricalMatch } from './types';

const DAY_MS = 86_400_000;

export type Venue = 'home' | 'away' | 'neutral';

export interface PreparedMatch {
  readonly match: HistoricalMatch;
  readonly weight: number;
  /** Goal signal per side: goals, blended with provider xG when present. */
  readonly homeSignal: number;
  readonly awaySignal: number;
  readonly homeUsedXg: boolean;
  readonly awayUsedXg: boolean;
}

/** One team's participation in one match. */
export interface Appearance {
  readonly team: string;
  readonly opponent: string;
  readonly venue: Venue;
  readonly opponentVenue: Venue;
  readonly kickoffAt: string;
  readonly weight: number;
  readonly scoredSignal: number;
  readonly concededSignal: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly xgFor: number | null;
  readonly xgAgainst: number | null;
}

export interface LeagueParameters {
  readonly matches: number;
  readonly effectiveMatches: number;
  readonly avgHomeGoals: number;
  readonly avgAwayGoals: number;
  readonly xgCoverage: number;
}

export interface TeamRatings {
  readonly attack: number;
  readonly defence: number;
  readonly homeAttack: number;
  readonly homeDefence: number;
  readonly awayAttack: number;
  readonly awayDefence: number;
  readonly rawAttack: number | null;
  readonly rawDefence: number | null;
  readonly matches: number;
  readonly homeMatches: number;
  readonly awayMatches: number;
  readonly effectiveMatches: number;
  readonly usedVenueSpecific: { readonly home: boolean; readonly away: boolean };
}

export interface FittedStrengths {
  readonly league: LeagueParameters;
  readonly teams: ReadonlyMap<string, TeamRatings>;
  readonly appearances: ReadonlyMap<string, readonly Appearance[]>;
  readonly iterations: number;
  readonly converged: boolean;
}

// ---------------------------------------------------------------------------
// History preparation
// ---------------------------------------------------------------------------

/** Goal signal for one side. Missing xG is never imputed: goals are used alone. */
export function goalSignal(goals: number, xg: number | null, xgWeight: number): { value: number; usedXg: boolean } {
  if (xg === null || !Number.isFinite(xg) || xg < 0 || xgWeight === 0) return { value: goals, usedXg: false };
  return { value: (1 - xgWeight) * goals + xgWeight * xg, usedXg: true };
}

export function timeDecayWeight(ageDays: number, halfLifeDays: number): number {
  return 0.5 ** (Math.max(0, ageDays) / halfLifeDays);
}

function isValidMatch(m: HistoricalMatch): boolean {
  return (
    m.homeTeamId !== m.awayTeamId &&
    Number.isInteger(m.homeGoals) &&
    Number.isInteger(m.awayGoals) &&
    m.homeGoals >= 0 &&
    m.awayGoals >= 0 &&
    !Number.isNaN(Date.parse(m.kickoffAt))
  );
}

/**
 * Keeps valid matches strictly before `asOf` within the lookback window and
 * attaches weights and goal signals. Matches are returned newest first.
 */
export function prepareHistory(
  history: readonly HistoricalMatch[],
  asOf: Date,
  config: EngineConfig,
): { matches: PreparedMatch[]; invalid: number } {
  const asOfMs = asOf.getTime();
  const earliest = asOfMs - config.lookbackDays * DAY_MS;
  const matches: PreparedMatch[] = [];
  let invalid = 0;

  for (const match of history) {
    if (!isValidMatch(match)) {
      invalid++;
      continue;
    }
    const kickoff = Date.parse(match.kickoffAt);
    if (kickoff >= asOfMs || kickoff < earliest) continue;

    const home = goalSignal(match.homeGoals, match.homeXg, config.xgWeight);
    const away = goalSignal(match.awayGoals, match.awayXg, config.xgWeight);
    matches.push({
      match,
      weight: timeDecayWeight((asOfMs - kickoff) / DAY_MS, config.timeDecayHalfLifeDays),
      homeSignal: home.value,
      awaySignal: away.value,
      homeUsedXg: home.usedXg,
      awayUsedXg: away.usedXg,
    });
  }

  matches.sort((a, b) => Date.parse(b.match.kickoffAt) - Date.parse(a.match.kickoffAt) || a.match.fixtureId.localeCompare(b.match.fixtureId));
  return { matches, invalid };
}

// ---------------------------------------------------------------------------
// League baseline
// ---------------------------------------------------------------------------

export function computeLeagueParameters(matches: readonly PreparedMatch[]): LeagueParameters {
  const venueMatches = matches.filter((m) => !m.match.neutralVenue);
  const source = venueMatches.length > 0 ? venueMatches : matches;

  let weight = 0;
  let home = 0;
  let away = 0;
  for (const m of source) {
    weight += m.weight;
    home += m.weight * m.homeSignal;
    away += m.weight * m.awaySignal;
  }
  const withXg = matches.filter((m) => m.homeUsedXg || m.awayUsedXg).length;

  return {
    matches: matches.length,
    effectiveMatches: weight,
    avgHomeGoals: weight > 0 ? home / weight : 0,
    avgAwayGoals: weight > 0 ? away / weight : 0,
    xgCoverage: matches.length > 0 ? withXg / matches.length : 0,
  };
}

/** League-average goals for a side at a venue. Neutral venues use the geometric mean. */
export function venueBase(league: LeagueParameters, venue: Venue): number {
  if (venue === 'home') return league.avgHomeGoals;
  if (venue === 'away') return league.avgAwayGoals;
  return Math.sqrt(league.avgHomeGoals * league.avgAwayGoals);
}

// ---------------------------------------------------------------------------
// Appearances
// ---------------------------------------------------------------------------

export function toAppearances(matches: readonly PreparedMatch[]): Map<string, Appearance[]> {
  const byTeam = new Map<string, Appearance[]>();
  const add = (a: Appearance) => {
    const list = byTeam.get(a.team);
    if (list) list.push(a);
    else byTeam.set(a.team, [a]);
  };

  for (const p of matches) {
    const m = p.match;
    const neutral = m.neutralVenue === true;
    add({
      team: m.homeTeamId,
      opponent: m.awayTeamId,
      venue: neutral ? 'neutral' : 'home',
      opponentVenue: neutral ? 'neutral' : 'away',
      kickoffAt: m.kickoffAt,
      weight: p.weight,
      scoredSignal: p.homeSignal,
      concededSignal: p.awaySignal,
      goalsFor: m.homeGoals,
      goalsAgainst: m.awayGoals,
      xgFor: m.homeXg,
      xgAgainst: m.awayXg,
    });
    add({
      team: m.awayTeamId,
      opponent: m.homeTeamId,
      venue: neutral ? 'neutral' : 'away',
      opponentVenue: neutral ? 'neutral' : 'home',
      kickoffAt: m.kickoffAt,
      weight: p.weight,
      scoredSignal: p.awaySignal,
      concededSignal: p.homeSignal,
      goalsFor: m.awayGoals,
      goalsAgainst: m.homeGoals,
      xgFor: m.awayXg,
      xgAgainst: m.homeXg,
    });
  }
  return byTeam;
}

// ---------------------------------------------------------------------------
// Fitting
// ---------------------------------------------------------------------------

/** Gamma–Poisson posterior mean with prior mean `priorMean` and prior weight `k`. */
export function shrunkRate(observed: number, expected: number, priorWeight: number, priorMean = 1): number {
  const denominator = expected + priorWeight;
  return denominator > 0 ? (observed + priorWeight * priorMean) / denominator : priorMean;
}

function geometricMean(values: Iterable<number>): number {
  let sum = 0;
  let n = 0;
  for (const v of values) {
    sum += Math.log(v);
    n++;
  }
  return n > 0 ? Math.exp(sum / n) : 1;
}

export function fitStrengths(matches: readonly PreparedMatch[], config: EngineConfig): FittedStrengths {
  const league = computeLeagueParameters(matches);
  const appearances = toAppearances(matches);
  const teams = [...appearances.keys()].sort();
  const k = config.strengthPriorWeight;

  const attack = new Map(teams.map((t) => [t, 1]));
  const defence = new Map(teams.map((t) => [t, 1]));
  const get = (map: Map<string, number>, team: string) => map.get(team) ?? 1;

  let iterations = 0;
  let converged = false;
  while (iterations < config.fitMaxIterations) {
    iterations++;
    let maxChange = 0;

    for (const team of teams) {
      let observed = 0;
      let expected = 0;
      for (const a of appearances.get(team) ?? []) {
        observed += a.weight * a.scoredSignal;
        expected += a.weight * venueBase(league, a.venue) * get(defence, a.opponent);
      }
      const next = shrunkRate(observed, expected, k);
      maxChange = Math.max(maxChange, Math.abs(next - get(attack, team)));
      attack.set(team, next);
    }

    // Identifiability: attack × c and defence ÷ c fit equally well. Fix the
    // geometric mean of attack at 1; defence absorbs the scale.
    const scale = geometricMean(attack.values());
    for (const team of teams) attack.set(team, get(attack, team) / scale);

    for (const team of teams) {
      let observed = 0;
      let expected = 0;
      for (const a of appearances.get(team) ?? []) {
        observed += a.weight * a.concededSignal;
        expected += a.weight * venueBase(league, a.opponentVenue) * get(attack, a.opponent);
      }
      const next = shrunkRate(observed, expected, k);
      maxChange = Math.max(maxChange, Math.abs(next - get(defence, team)));
      defence.set(team, next);
    }

    if (maxChange < config.fitTolerance) {
      converged = true;
      break;
    }
  }

  const ratings = new Map<string, TeamRatings>();
  for (const team of teams) {
    const list = appearances.get(team) ?? [];
    const overallAttack = get(attack, team);
    const overallDefence = get(defence, team);

    const venueRating = (venue: 'home' | 'away') => {
      const atVenue = list.filter((a) => a.venue === venue);
      if (atVenue.length < config.minVenueMatches) {
        return { attack: overallAttack, defence: overallDefence, used: false, count: atVenue.length };
      }
      let scored = 0;
      let expScored = 0;
      let conceded = 0;
      let expConceded = 0;
      for (const a of atVenue) {
        scored += a.weight * a.scoredSignal;
        expScored += a.weight * venueBase(league, a.venue) * get(defence, a.opponent);
        conceded += a.weight * a.concededSignal;
        expConceded += a.weight * venueBase(league, a.opponentVenue) * get(attack, a.opponent);
      }
      return {
        attack: shrunkRate(scored, expScored, config.venuePriorWeight, overallAttack),
        defence: shrunkRate(conceded, expConceded, config.venuePriorWeight, overallDefence),
        used: true,
        count: atVenue.length,
      };
    };

    const home = venueRating('home');
    const away = venueRating('away');

    // Unadjusted ratios (no opponent adjustment, no shrinkage) for the explanation.
    let w = 0;
    let scoredW = 0;
    let concededW = 0;
    let baseForW = 0;
    let baseAgainstW = 0;
    for (const a of list) {
      w += a.weight;
      scoredW += a.weight * a.scoredSignal;
      concededW += a.weight * a.concededSignal;
      baseForW += a.weight * venueBase(league, a.venue);
      baseAgainstW += a.weight * venueBase(league, a.opponentVenue);
    }

    ratings.set(team, {
      attack: overallAttack,
      defence: overallDefence,
      homeAttack: home.attack,
      homeDefence: home.defence,
      awayAttack: away.attack,
      awayDefence: away.defence,
      rawAttack: baseForW > 0 ? scoredW / baseForW : null,
      rawDefence: baseAgainstW > 0 ? concededW / baseAgainstW : null,
      matches: list.length,
      homeMatches: home.count,
      awayMatches: away.count,
      effectiveMatches: w,
      usedVenueSpecific: { home: home.used, away: away.used },
    });
  }

  return { league, teams: ratings, appearances, iterations, converged };
}

/** Attack/defence a team brings to a venue (neutral → overall). */
export function ratingAt(r: TeamRatings, venue: Venue): { attack: number; defence: number } {
  if (venue === 'home') return { attack: r.homeAttack, defence: r.homeDefence };
  if (venue === 'away') return { attack: r.awayAttack, defence: r.awayDefence };
  return { attack: r.attack, defence: r.defence };
}
