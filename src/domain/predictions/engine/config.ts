/**
 * Engine parameters and model versioning.
 *
 * The model version is `<ENGINE_VERSION>+<config hash>`, so any parameter
 * change produces a different version automatically and predictions stay
 * traceable to the exact settings that produced them.
 */

export const MODEL_NAME = 'goalpredict-poisson';
/** Bump when the algorithm (not just parameters) changes. */
export const ENGINE_VERSION = '1.0.0';

export interface EngineConfig {
  /** Matches in the recent-form window (5–10). */
  readonly formWindow: number;
  /** Minimum recent matches before a form adjustment is applied. */
  readonly minFormMatches: number;
  /** Minimum completed league matches in the history window. */
  readonly minLeagueMatches: number;
  /** Minimum matches per team before it can be predicted. */
  readonly minTeamMatches: number;
  /** Minimum home (or away) matches before venue-specific strengths are used. */
  readonly minVenueMatches: number;
  /** Only matches this many days before the prediction time are used. */
  readonly lookbackDays: number;
  /** Half-life of the exponential time-decay weight, in days. */
  readonly timeDecayHalfLifeDays: number;
  /** Prior weight (in expected goals) pulling team strengths towards league average. */
  readonly strengthPriorWeight: number;
  /** Prior weight pulling venue-specific strengths towards the team's overall strength. */
  readonly venuePriorWeight: number;
  /** Prior weight pulling the recent-form ratio towards 1. */
  readonly formPriorWeight: number;
  /** Exponent applied to the shrunk form ratio (0 = ignore form, 1 = full effect). */
  readonly formWeight: number;
  /** Share of provider xG in the per-match goal signal when xG exists (0 = goals only). */
  readonly xgWeight: number;
  /** Score matrix size: goals 0..maxGoals for each side. */
  readonly maxGoals: number;
  /** Dixon–Coles low-score correlation. 0 = independent Poisson. */
  readonly rho: number;
  readonly fitMaxIterations: number;
  readonly fitTolerance: number;
  /** Safety bounds for expected goals. */
  readonly minExpectedGoals: number;
  readonly maxExpectedGoals: number;
  readonly topScoresCount: number;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = Object.freeze({
  formWindow: 6,
  minFormMatches: 5,
  minLeagueMatches: 40,
  minTeamMatches: 6,
  minVenueMatches: 3,
  lookbackDays: 400,
  timeDecayHalfLifeDays: 180,
  strengthPriorWeight: 4,
  venuePriorWeight: 6,
  formPriorWeight: 4,
  formWeight: 0.35,
  xgWeight: 0.4,
  maxGoals: 10,
  rho: 0,
  fitMaxIterations: 100,
  fitTolerance: 1e-8,
  minExpectedGoals: 0.1,
  maxExpectedGoals: 5,
  topScoresCount: 10,
});

export class EngineConfigError extends Error {
  override readonly name = 'EngineConfigError';
}

export function resolveConfig(overrides: Partial<EngineConfig> = {}): EngineConfig {
  const config = { ...DEFAULT_ENGINE_CONFIG, ...overrides };
  const problems: string[] = [];
  const check = (condition: boolean, message: string) => {
    if (!condition) problems.push(message);
  };
  const isInt = Number.isInteger;

  check(isInt(config.formWindow) && config.formWindow >= 5 && config.formWindow <= 10, 'formWindow must be an integer in 5..10');
  check(isInt(config.minFormMatches) && config.minFormMatches >= 1 && config.minFormMatches <= config.formWindow, 'minFormMatches must be 1..formWindow');
  check(isInt(config.minLeagueMatches) && config.minLeagueMatches >= 10, 'minLeagueMatches must be an integer ≥ 10');
  check(isInt(config.minTeamMatches) && config.minTeamMatches >= 3, 'minTeamMatches must be an integer ≥ 3');
  check(isInt(config.minVenueMatches) && config.minVenueMatches >= 1, 'minVenueMatches must be an integer ≥ 1');
  check(config.lookbackDays > 0, 'lookbackDays must be > 0');
  check(config.timeDecayHalfLifeDays > 0, 'timeDecayHalfLifeDays must be > 0');
  check(config.strengthPriorWeight >= 0, 'strengthPriorWeight must be ≥ 0');
  check(config.venuePriorWeight >= 0, 'venuePriorWeight must be ≥ 0');
  check(config.formPriorWeight >= 0, 'formPriorWeight must be ≥ 0');
  check(config.formWeight >= 0 && config.formWeight <= 1, 'formWeight must be in 0..1');
  check(config.xgWeight >= 0 && config.xgWeight <= 1, 'xgWeight must be in 0..1');
  check(isInt(config.maxGoals) && config.maxGoals >= 6 && config.maxGoals <= 20, 'maxGoals must be an integer in 6..20');
  check(Math.abs(config.rho) < 0.3, 'rho must be in (-0.3, 0.3)');
  check(isInt(config.fitMaxIterations) && config.fitMaxIterations >= 1, 'fitMaxIterations must be ≥ 1');
  check(config.fitTolerance > 0, 'fitTolerance must be > 0');
  check(config.minExpectedGoals > 0 && config.minExpectedGoals < config.maxExpectedGoals, 'expected-goals bounds are invalid');
  check(isInt(config.topScoresCount) && config.topScoresCount >= 1, 'topScoresCount must be ≥ 1');

  if (problems.length > 0) throw new EngineConfigError(`Invalid engine config: ${problems.join('; ')}`);
  return Object.freeze(config);
}

/** 32-bit FNV-1a: small, deterministic, dependency-free. Not for security. */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function modelVersion(config: EngineConfig): string {
  const canonical = Object.keys(config)
    .sort()
    .map((key) => `${key}=${String(config[key as keyof EngineConfig])}`)
    .join(';');
  return `${ENGINE_VERSION}+${fnv1a(canonical)}`;
}
