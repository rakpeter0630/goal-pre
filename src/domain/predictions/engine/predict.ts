/**
 * GoalPredict statistical prediction engine.
 *
 *   λ_home = league_base × home_advantage × attack_home(venue) × defence_away(venue)
 *            × recent_attack_form_home × recent_defence_form_away
 *   λ_away = league_base ÷ home_advantage × attack_away(venue) × defence_home(venue)
 *            × recent_attack_form_away × recent_defence_form_home
 *
 * where league_base = √(avg home goals × avg away goals) and
 * home_advantage = √(avg home goals ÷ avg away goals).
 * The score matrix is Poisson(λ_home) × Poisson(λ_away), with an optional
 * Dixon–Coles correction, and every market is derived from that matrix.
 */
import { MODEL_NAME, modelVersion, resolveConfig, type EngineConfig } from './config';
import { buildSummary, factor, pct } from './explain';
import { analyseForm } from './form';
import { deepFreeze } from './freeze';
import { bothTeamsToScore, OVER_UNDER_LINES, outcomeProbabilities, overUnder, topScorelines } from './markets';
import { buildScoreMatrix } from './score-matrix';
import { fitStrengths, prepareHistory, ratingAt, type FittedStrengths, type TeamRatings } from './strengths';
import type {
  FixtureToPredict,
  HistoricalMatch,
  InsufficientDataReason,
  LeagueBaseline,
  MatchPrediction,
  PredictionFactor,
  PredictionResult,
  TeamAnalysis,
} from './types';

export interface PredictOptions {
  /** Prediction time. Only matches that kicked off before it are used. Must not be after kickoff. */
  readonly asOf: Date;
  readonly config?: Partial<EngineConfig>;
  /** Re-use a model already fitted for the same history/asOf/config (backtests). */
  readonly fitted?: FittedStrengths;
}

const round = (value: number, digits = 6) => Number(value.toFixed(digits));

function teamAnalysis(teamId: string, ratings: TeamRatings, fitted: FittedStrengths, config: EngineConfig): TeamAnalysis {
  return {
    teamId,
    strength: {
      attack: round(ratings.attack, 4),
      defence: round(ratings.defence, 4),
      homeAttack: round(ratings.homeAttack, 4),
      homeDefence: round(ratings.homeDefence, 4),
      awayAttack: round(ratings.awayAttack, 4),
      awayDefence: round(ratings.awayDefence, 4),
      rawAttack: ratings.rawAttack === null ? null : round(ratings.rawAttack, 4),
      rawDefence: ratings.rawDefence === null ? null : round(ratings.rawDefence, 4),
      matches: ratings.matches,
      homeMatches: ratings.homeMatches,
      awayMatches: ratings.awayMatches,
      effectiveMatches: round(ratings.effectiveMatches, 2),
      usedVenueSpecific: ratings.usedVenueSpecific,
    },
    form: analyseForm(teamId, fitted, config),
  };
}

/** Checks the minimum-sample rules. Returns every unmet requirement, not just the first. */
export function checkSampleRequirements(
  fixture: FixtureToPredict,
  fitted: FittedStrengths | null,
  historyMatches: number,
  config: EngineConfig,
): InsufficientDataReason[] {
  const reasons: InsufficientDataReason[] = [];
  if (fixture.homeTeamId === fixture.awayTeamId) {
    reasons.push({ code: 'same_team', message: 'Home and away team are the same' });
    return reasons;
  }
  if (historyMatches < config.minLeagueMatches) {
    reasons.push({
      code: 'league_sample_too_small',
      message: `Only ${historyMatches} completed matches in the history window; at least ${config.minLeagueMatches} are required`,
      required: config.minLeagueMatches,
      actual: historyMatches,
    });
  }
  const homeMatches = fitted?.teams.get(fixture.homeTeamId)?.matches ?? 0;
  const awayMatches = fitted?.teams.get(fixture.awayTeamId)?.matches ?? 0;
  if (homeMatches < config.minTeamMatches) {
    reasons.push({
      code: 'home_team_sample_too_small',
      message: `Home team has ${homeMatches} matches in the history window; at least ${config.minTeamMatches} are required`,
      required: config.minTeamMatches,
      actual: homeMatches,
    });
  }
  if (awayMatches < config.minTeamMatches) {
    reasons.push({
      code: 'away_team_sample_too_small',
      message: `Away team has ${awayMatches} matches in the history window; at least ${config.minTeamMatches} are required`,
      required: config.minTeamMatches,
      actual: awayMatches,
    });
  }
  return reasons;
}

/** Fits the strength model on everything known before `asOf`. */
export function fitForDate(history: readonly HistoricalMatch[], asOf: Date, config: EngineConfig): { fitted: FittedStrengths; historyMatches: number } {
  const { matches } = prepareHistory(history, asOf, config);
  return { fitted: fitStrengths(matches, config), historyMatches: matches.length };
}

export function predictMatch(history: readonly HistoricalMatch[], fixture: FixtureToPredict, options: PredictOptions): PredictionResult {
  const config = resolveConfig(options.config);
  const kickoff = Date.parse(fixture.kickoffAt);
  if (Number.isNaN(kickoff)) throw new RangeError(`Invalid kickoff time "${fixture.kickoffAt}"`);
  if (options.asOf.getTime() > kickoff) {
    throw new RangeError('Prediction time is after kickoff: predictions must only use information available before the match');
  }

  const { fitted, historyMatches } = options.fitted
    ? { fitted: options.fitted, historyMatches: options.fitted.league.matches }
    : fitForDate(history, options.asOf, config);

  const reasons = checkSampleRequirements(fixture, fitted, historyMatches, config);
  if (reasons.length > 0) return deepFreeze({ ok: false, reasons });

  const homeRatings = fitted.teams.get(fixture.homeTeamId);
  const awayRatings = fitted.teams.get(fixture.awayTeamId);
  if (!homeRatings || !awayRatings) throw new Error('unreachable: ratings checked by sample requirements');

  const league = fitted.league;
  const neutral = fixture.neutralVenue;
  const homeVenue = neutral ? 'neutral' : 'home';
  const awayVenue = neutral ? 'neutral' : 'away';

  const home = teamAnalysis(fixture.homeTeamId, homeRatings, fitted, config);
  const away = teamAnalysis(fixture.awayTeamId, awayRatings, fitted, config);
  const homeAtVenue = ratingAt(homeRatings, homeVenue);
  const awayAtVenue = ratingAt(awayRatings, awayVenue);

  const leagueBase = Math.sqrt(league.avgHomeGoals * league.avgAwayGoals);
  const homeAdvantage = neutral ? 1 : Math.sqrt(league.avgHomeGoals / league.avgAwayGoals);

  const factors: PredictionFactor[] = [
    factor('league_baseline', 'home', leagueBase, `League average goals per team per match (${leagueBase.toFixed(3)})`),
    factor('home_advantage', 'home', homeAdvantage, neutral ? 'Neutral venue: no home advantage' : `Home advantage ${pct(homeAdvantage)}`),
    factor('attack_strength', 'home', homeAtVenue.attack, `Home team ${neutral ? 'overall' : 'home'} attack ${pct(homeAtVenue.attack)} (opponent-adjusted)`),
    factor('opponent_defence', 'home', awayAtVenue.defence, `Away team ${neutral ? 'overall' : 'away'} defence: concedes ${pct(awayAtVenue.defence)} vs average`),
    factor('recent_attack_form', 'home', home.form.attackFactor, home.form.sufficient ? `Home team recent attacking form ${pct(home.form.attackFactor)}` : 'Home team form not applied (too few recent matches)'),
    factor('opponent_defence_form', 'home', away.form.defenceFactor, away.form.sufficient ? `Away team recent defensive form ${pct(away.form.defenceFactor)}` : 'Away team form not applied (too few recent matches)'),
    factor('league_baseline', 'away', leagueBase, `League average goals per team per match (${leagueBase.toFixed(3)})`),
    factor('home_advantage', 'away', 1 / homeAdvantage, neutral ? 'Neutral venue: no home disadvantage' : `Playing away ${pct(1 / homeAdvantage)}`),
    factor('attack_strength', 'away', awayAtVenue.attack, `Away team ${neutral ? 'overall' : 'away'} attack ${pct(awayAtVenue.attack)} (opponent-adjusted)`),
    factor('opponent_defence', 'away', homeAtVenue.defence, `Home team ${neutral ? 'overall' : 'home'} defence: concedes ${pct(homeAtVenue.defence)} vs average`),
    factor('recent_attack_form', 'away', away.form.attackFactor, away.form.sufficient ? `Away team recent attacking form ${pct(away.form.attackFactor)}` : 'Away team form not applied (too few recent matches)'),
    factor('opponent_defence_form', 'away', home.form.defenceFactor, home.form.sufficient ? `Home team recent defensive form ${pct(home.form.defenceFactor)}` : 'Home team form not applied (too few recent matches)'),
  ];

  const product = (side: 'home' | 'away') => factors.filter((f) => f.side === side).reduce((acc, f) => acc * f.multiplier, 1);
  const rawHome = product('home');
  const rawAway = product('away');
  const clamp = (v: number) => Math.min(config.maxExpectedGoals, Math.max(config.minExpectedGoals, v));
  const lambdaHome = clamp(rawHome);
  const lambdaAway = clamp(rawAway);
  const lambdaClamped = lambdaHome !== rawHome || lambdaAway !== rawAway;

  const matrix = buildScoreMatrix(lambdaHome, lambdaAway, config.maxGoals, config.rho);
  const probabilities = outcomeProbabilities(matrix.cells);
  const topScores = topScorelines(matrix.cells, config.topScoresCount);
  const mostLikelyScore = topScores[0];
  if (!mostLikelyScore) throw new Error('unreachable: score matrix is never empty');
  const lines = OVER_UNDER_LINES.map((line) => overUnder(matrix.cells, line));
  const overUnder25 = lines.find((l) => l.line === 2.5) ?? overUnder(matrix.cells, 2.5);

  const leagueBaseline: LeagueBaseline = {
    matches: league.matches,
    avgHomeGoals: round(league.avgHomeGoals, 4),
    avgAwayGoals: round(league.avgAwayGoals, 4),
    homeAdvantageRatio: round(league.avgHomeGoals / league.avgAwayGoals, 4),
    xgCoverage: round(league.xgCoverage, 4),
  };

  const warnings: string[] = [];
  if (league.xgCoverage < 1) {
    warnings.push(
      league.xgCoverage === 0
        ? 'No provider xG in the history window: strengths use goals only.'
        : `Provider xG available for ${(league.xgCoverage * 100).toFixed(0)}% of matches; the rest use goals only (no xG imputed).`,
    );
  }
  for (const [label, team] of [['Home', home], ['Away', away]] as const) {
    const venue = label === 'Home' ? 'home' : 'away';
    if (!neutral && !team.strength.usedVenueSpecific[venue]) {
      const count = venue === 'home' ? team.strength.homeMatches : team.strength.awayMatches;
      warnings.push(`${label} team has ${count} ${venue} match(es) (minimum ${config.minVenueMatches}): overall strength used instead of ${venue}-specific.`);
    }
    if (!team.form.sufficient) {
      warnings.push(`${label} team has ${team.form.matches} recent match(es) (minimum ${config.minFormMatches}): no form adjustment.`);
    }
  }
  if (lambdaClamped) warnings.push(`Expected goals clamped to [${config.minExpectedGoals}, ${config.maxExpectedGoals}].`);
  if (!fitted.converged) warnings.push(`Strength fit stopped after ${fitted.iterations} iterations without full convergence.`);

  const prediction: MatchPrediction = {
    modelName: MODEL_NAME,
    modelVersion: modelVersion(config),
    fixture: { ...fixture },
    asOf: options.asOf.toISOString(),
    expectedGoals: { home: lambdaHome, away: lambdaAway },
    probabilities,
    scoreMatrix: matrix.cells,
    topScores,
    mostLikelyScore,
    overUnder: lines,
    overUnder25,
    btts: bothTeamsToScore(matrix.cells),
    explanation: {
      league: leagueBaseline,
      home,
      away,
      factors,
      warnings,
      summary: buildSummary({
        league: leagueBaseline,
        home,
        away,
        expectedGoals: { home: lambdaHome, away: lambdaAway },
        probabilities,
        mostLikely: mostLikelyScore,
        neutralVenue: neutral,
      }),
    },
    diagnostics: {
      historyMatches,
      fitIterations: fitted.iterations,
      fitConverged: fitted.converged,
      truncatedMass: matrix.truncatedMass,
      lambdaClamped,
    },
  };

  return { ok: true, prediction: deepFreeze(prediction) };
}
