import type { HistoricalMatch } from '@/domain/predictions/engine/types';

const DAY_MS = 86_400_000;

/** Deterministic PRNG (mulberry32) so synthetic leagues are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Knuth's Poisson sampler: fine for the small λ of football scores. */
export function samplePoisson(lambda: number, random: () => number): number {
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= random();
  } while (p > limit);
  return k - 1;
}

export interface TrueTeam {
  readonly id: string;
  readonly attack: number;
  readonly defence: number;
}

export interface SyntheticLeagueOptions {
  readonly teams: readonly TrueTeam[];
  readonly seasons: number;
  readonly startDate: string;
  readonly avgHomeGoals: number;
  readonly avgAwayGoals: number;
  readonly seed: number;
  /** When given, xG is attached as λ (the true rate) for this share of matches, else null. */
  readonly xgShare?: number;
}

/**
 * Double round-robin seasons generated from known strengths:
 *   home goals ~ Poisson(avgHome × attack_home × defence_away)
 *   away goals ~ Poisson(avgAway × attack_away × defence_home)
 * One round per week, all matches of a round on the same day at 15:00 UTC.
 */
export function generateLeague(options: SyntheticLeagueOptions): HistoricalMatch[] {
  const random = mulberry32(options.seed);
  const ids = options.teams.map((t) => t.id);
  const byId = new Map(options.teams.map((t) => [t.id, t]));
  const n = ids.length;
  if (n % 2 !== 0) throw new Error('use an even number of teams');

  // Circle method round-robin schedule.
  const rounds: [string, string][][] = [];
  const rotating = ids.slice(1);
  for (let r = 0; r < n - 1; r++) {
    const order = [ids[0]!, ...rotating];
    const pairs: [string, string][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = order[i]!;
      const b = order[n - 1 - i]!;
      pairs.push(r % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(pairs);
    rotating.unshift(rotating.pop()!);
  }
  const fullSeason = [...rounds, ...rounds.map((pairs) => pairs.map(([h, a]) => [a, h] as [string, string]))];

  const matches: HistoricalMatch[] = [];
  let day = Date.parse(`${options.startDate}T15:00:00Z`);
  let seq = 0;
  for (let s = 0; s < options.seasons; s++) {
    for (const round of fullSeason) {
      for (const [homeId, awayId] of round) {
        const home = byId.get(homeId)!;
        const away = byId.get(awayId)!;
        const lambdaHome = options.avgHomeGoals * home.attack * away.defence;
        const lambdaAway = options.avgAwayGoals * away.attack * home.defence;
        const withXg = options.xgShare !== undefined && random() < options.xgShare;
        matches.push({
          fixtureId: `m${String(++seq).padStart(5, '0')}`,
          kickoffAt: new Date(day).toISOString(),
          homeTeamId: homeId,
          awayTeamId: awayId,
          homeGoals: samplePoisson(lambdaHome, random),
          awayGoals: samplePoisson(lambdaAway, random),
          homeXg: withXg ? Number(lambdaHome.toFixed(2)) : null,
          awayXg: withXg ? Number(lambdaAway.toFixed(2)) : null,
        });
      }
      day += 7 * DAY_MS;
    }
    day += 60 * DAY_MS; // summer break
  }
  return matches;
}

/** Balanced league: every match ends with the same score, so every team is exactly average. */
export function constantScoreLeague(teamCount: number, rounds: number, homeGoals: number, awayGoals: number, start = '2025-08-01'): HistoricalMatch[] {
  const teams = Array.from({ length: teamCount }, (_, i) => ({ id: `T${i + 1}`, attack: 1, defence: 1 }));
  return generateLeague({ teams, seasons: 1, startDate: start, avgHomeGoals: 1, avgAwayGoals: 1, seed: 1 })
    .slice(0, rounds * (teamCount / 2))
    .map((m) => ({ ...m, homeGoals, awayGoals }));
}

export const SIX_TEAMS: readonly TrueTeam[] = [
  { id: 'STRONG', attack: 1.6, defence: 0.65 },
  { id: 'GOOD', attack: 1.25, defence: 0.85 },
  { id: 'MID1', attack: 1.0, defence: 1.0 },
  { id: 'MID2', attack: 0.95, defence: 1.05 },
  { id: 'POOR', attack: 0.8, defence: 1.25 },
  { id: 'WEAK', attack: 0.65, defence: 1.45 },
];
