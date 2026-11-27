/** Raw API-Football v3 payload builders for tests. */

type Score = { home: number | null; away: number | null };
const NO_SCORE: Score = { home: null, away: null };

export interface RawFixtureOverrides {
  id?: number;
  status?: string;
  elapsed?: number | null;
  timestamp?: number | null;
  date?: string;
  round?: string | null;
  homeId?: number;
  awayId?: number;
  goals?: Score;
  halftime?: Score;
  fulltime?: Score;
  extratime?: Score;
  penalty?: Score;
  statistics?: unknown[];
  lineups?: unknown[];
}

export function rawFixture(o: RawFixtureOverrides = {}): Record<string, unknown> {
  const item: Record<string, unknown> = {
    fixture: {
      id: o.id ?? 1001,
      referee: 'M. Referee',
      timezone: 'UTC',
      date: o.date ?? '2026-12-05T15:00:00+00:00',
      timestamp: o.timestamp === undefined ? 1_796_482_800 : o.timestamp,
      venue: { id: 556, name: 'Example Stadium', city: 'Example City' },
      status: { long: 'x', short: o.status ?? 'FT', elapsed: o.elapsed === undefined ? 90 : o.elapsed },
    },
    league: { id: 39, name: 'Premier League', country: 'England', season: 2026, round: o.round === undefined ? 'Regular Season - 14' : o.round },
    teams: {
      home: { id: o.homeId ?? 1, name: 'Home FC', logo: 'https://img.example/1.png', winner: null },
      away: { id: o.awayId ?? 2, name: 'Away FC', logo: null, winner: null },
    },
    goals: o.goals ?? { home: 2, away: 1 },
    score: {
      halftime: o.halftime ?? { home: 1, away: 0 },
      fulltime: o.fulltime ?? o.goals ?? { home: 2, away: 1 },
      extratime: o.extratime ?? NO_SCORE,
      penalty: o.penalty ?? NO_SCORE,
    },
  };
  if (o.statistics) item['statistics'] = o.statistics;
  if (o.lineups) item['lineups'] = o.lineups;
  return item;
}

export function rawStatistics(teamId: number, entries: readonly [string, unknown][]): Record<string, unknown> {
  return {
    team: { id: teamId, name: `Team ${teamId}`, logo: null },
    statistics: entries.map(([type, value]) => ({ type, value })),
  };
}

export function envelope(response: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { get: 'x', parameters: {}, errors: [], results: response.length, paging: { current: 1, total: 1 }, response, ...extra };
}

export function errorEnvelope(errors: Record<string, string>): Record<string, unknown> {
  return { get: 'x', parameters: {}, errors, results: 0, paging: { current: 1, total: 1 }, response: [] };
}
