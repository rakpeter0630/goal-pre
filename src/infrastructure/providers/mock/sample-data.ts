/**
 * SAMPLE DATA FOR LOCAL DEVELOPMENT. NOT REAL FOOTBALL DATA.
 *
 * Payloads follow the API-Football v3 response format so they go through the
 * same validation and normalisation as live data. Teams, players and scores are
 * fictional. Only the league id (39) matches the seeded Premier League row,
 * so local syncs find a league to attach to.
 *
 * Where a real provider would leave a value out, the sample does too: one
 * finished match has no statistics, and some statistic values are null.
 */

const DAY_MS = 86_400_000;

export const MOCK_LEAGUE_ID = 39;
export const MOCK_SEASON = 2026;

export const MOCK_TEAMS = [
  { id: 900_001, name: 'Northbridge FC', code: 'NBR', founded: 1886, venue: { id: 990_001, name: 'Harbour Lane', city: 'Northbridge', capacity: 41_000 } },
  { id: 900_002, name: 'Riverside Athletic', code: 'RVA', founded: 1902, venue: { id: 990_002, name: 'Mill Road', city: 'Riverside', capacity: 28_500 } },
  { id: 900_003, name: 'Eastport City', code: 'EPC', founded: 1894, venue: { id: 990_003, name: 'Dockside Park', city: 'Eastport', capacity: 52_000 } },
  { id: 900_004, name: 'Westvale Rovers', code: null, founded: null, venue: null },
] as const;

export const MOCK_FIXTURE_IDS = {
  finishedWithStats: 910_001,
  finishedWithoutStats: 910_002,
  upcomingSoon: 910_003,
  upcomingLater: 910_004,
} as const;

type MockTeam = (typeof MOCK_TEAMS)[number];

const teamRef = (team: MockTeam) => ({ id: team.id, name: team.name, logo: `https://media.example.invalid/teams/${team.id}.png` });

function team(index: 0 | 1 | 2 | 3): MockTeam {
  return MOCK_TEAMS[index];
}

export function leaguesResponse() {
  return [
    {
      league: { id: MOCK_LEAGUE_ID, name: 'Premier League', type: 'League', logo: 'https://media.example.invalid/leagues/39.png' },
      country: { name: 'England', code: 'GB-ENG', flag: null },
      seasons: [
        {
          year: 2025,
          start: '2025-08-15',
          end: '2026-05-24',
          current: false,
          coverage: {
            fixtures: { events: true, lineups: true, statistics_fixtures: true, statistics_players: true },
            standings: true,
            injuries: true,
          },
        },
        {
          year: MOCK_SEASON,
          start: '2026-08-15',
          end: '2027-05-23',
          current: true,
          coverage: {
            fixtures: { events: true, lineups: true, statistics_fixtures: true, statistics_players: false },
            standings: true,
            injuries: true,
          },
        },
      ],
    },
  ];
}

export function teamsResponse() {
  return MOCK_TEAMS.map((t) => ({
    team: { id: t.id, name: t.name, code: t.code, country: 'England', founded: t.founded, national: false, logo: teamRef(t).logo },
    venue: t.venue ? { ...t.venue, address: null, surface: 'grass', image: null } : { id: null, name: null, address: null, city: null, capacity: null, surface: null, image: null },
  }));
}

interface FixtureSpec {
  readonly id: number;
  readonly kickoff: Date;
  readonly matchday: number;
  readonly home: MockTeam;
  readonly away: MockTeam;
  readonly status: 'NS' | 'FT';
  readonly ft?: readonly [number, number];
  readonly ht?: readonly [number, number];
}

export function fixtureSpecs(now: Date): FixtureSpec[] {
  const at = (days: number, hourUtc: number) => {
    const base = new Date(Math.floor((now.getTime() + days * DAY_MS) / DAY_MS) * DAY_MS);
    return new Date(base.getTime() + hourUtc * 3_600_000);
  };
  return [
    { id: MOCK_FIXTURE_IDS.finishedWithStats, kickoff: at(-6, 15), matchday: 13, home: team(0), away: team(1), status: 'FT', ft: [2, 1], ht: [1, 0] },
    { id: MOCK_FIXTURE_IDS.finishedWithoutStats, kickoff: at(-3, 17), matchday: 14, home: team(2), away: team(3), status: 'FT', ft: [1, 1], ht: [0, 1] },
    { id: MOCK_FIXTURE_IDS.upcomingSoon, kickoff: at(2, 20), matchday: 15, home: team(1), away: team(2), status: 'NS' },
    { id: MOCK_FIXTURE_IDS.upcomingLater, kickoff: at(5, 14), matchday: 16, home: team(3), away: team(0), status: 'NS' },
  ];
}

const score = (pair: readonly [number, number] | undefined) => ({ home: pair?.[0] ?? null, away: pair?.[1] ?? null });

export function fixtureItem(spec: FixtureSpec, withDetails: boolean) {
  const finished = spec.status === 'FT';
  const item = {
    fixture: {
      id: spec.id,
      referee: finished ? 'A. Example' : null,
      timezone: 'UTC',
      date: spec.kickoff.toISOString().replace('.000Z', '+00:00'),
      timestamp: Math.floor(spec.kickoff.getTime() / 1000),
      venue: spec.home.venue ? { id: spec.home.venue.id, name: spec.home.venue.name, city: spec.home.venue.city } : { id: null, name: null, city: null },
      status: finished ? { long: 'Match Finished', short: 'FT', elapsed: 90 } : { long: 'Not Started', short: 'NS', elapsed: null },
    },
    league: { id: MOCK_LEAGUE_ID, name: 'Premier League', country: 'England', season: MOCK_SEASON, round: `Regular Season - ${spec.matchday}` },
    teams: {
      home: { ...teamRef(spec.home), winner: finished && spec.ft ? spec.ft[0] > spec.ft[1] : null },
      away: { ...teamRef(spec.away), winner: finished && spec.ft ? spec.ft[1] > spec.ft[0] : null },
    },
    goals: score(spec.ft),
    score: {
      halftime: score(spec.ht),
      fulltime: score(spec.ft),
      extratime: { home: null, away: null },
      penalty: { home: null, away: null },
    },
  };
  if (!withDetails) return item;
  return {
    ...item,
    statistics: spec.id === MOCK_FIXTURE_IDS.finishedWithStats ? statisticsResponse() : [],
    lineups: spec.id === MOCK_FIXTURE_IDS.finishedWithStats ? lineupsResponse() : [],
  };
}

export function statisticsResponse() {
  return [
    {
      team: teamRef(team(0)),
      statistics: [
        { type: 'Shots on Goal', value: 6 },
        { type: 'Shots off Goal', value: 5 },
        { type: 'Total Shots', value: 15 },
        { type: 'Blocked Shots', value: 4 },
        { type: 'Fouls', value: 11 },
        { type: 'Corner Kicks', value: 7 },
        { type: 'Offsides', value: 2 },
        { type: 'Ball Possession', value: '58%' },
        { type: 'Yellow Cards', value: 2 },
        { type: 'Red Cards', value: null },
        { type: 'Goalkeeper Saves', value: 2 },
        { type: 'Total passes', value: 512 },
        { type: 'Passes accurate', value: 441 },
        { type: 'Passes %', value: '86%' },
        { type: 'expected_goals', value: '1.84' },
      ],
    },
    {
      team: teamRef(team(1)),
      statistics: [
        { type: 'Shots on Goal', value: 3 },
        { type: 'Shots off Goal', value: 4 },
        { type: 'Total Shots', value: 9 },
        { type: 'Blocked Shots', value: 2 },
        { type: 'Fouls', value: 14 },
        { type: 'Corner Kicks', value: 3 },
        { type: 'Offsides', value: null },
        { type: 'Ball Possession', value: '42%' },
        { type: 'Yellow Cards', value: 3 },
        { type: 'Red Cards', value: null },
        { type: 'Goalkeeper Saves', value: 4 },
        { type: 'Total passes', value: 371 },
        { type: 'Passes accurate', value: 296 },
        { type: 'Passes %', value: '80%' },
        // No expected_goals entry: the provider did not supply xG for this side.
      ],
    },
  ];
}

const player = (id: number, name: string, number: number, pos: string, grid: string | null) => ({
  player: { id, name, number, pos, grid },
});

export function lineupsResponse() {
  return [
    {
      team: teamRef(team(0)),
      formation: '4-3-3',
      coach: { id: 980_001, name: 'Sample Coach North', photo: null },
      startXI: [
        player(970_001, 'N. Keeper', 1, 'G', '1:1'),
        player(970_002, 'N. Right Back', 2, 'D', '2:4'),
        player(970_003, 'N. Centre Back', 5, 'D', '2:3'),
        player(970_004, 'N. Centre Back II', 6, 'D', '2:2'),
        player(970_005, 'N. Left Back', 3, 'D', '2:1'),
        player(970_006, 'N. Midfielder', 8, 'M', '3:3'),
        player(970_007, 'N. Holding Mid', 4, 'M', '3:2'),
        player(970_008, 'N. Playmaker', 10, 'M', '3:1'),
        player(970_009, 'N. Right Wing', 7, 'F', '4:3'),
        player(970_010, 'N. Striker', 9, 'F', '4:2'),
        player(970_011, 'N. Left Wing', 11, 'F', '4:1'),
      ],
      substitutes: [player(970_012, 'N. Reserve Keeper', 13, 'G', null), player(970_013, 'N. Super Sub', 19, 'F', null)],
    },
    {
      team: teamRef(team(1)),
      formation: null,
      coach: null,
      startXI: [player(971_001, 'R. Keeper', 1, 'G', null)],
      substitutes: [],
    },
  ];
}

export function standingsResponse() {
  const row = (rank: number, t: MockTeam, w: number, d: number, l: number, gf: number, ga: number, form: string) => ({
    rank,
    team: teamRef(t),
    points: w * 3 + d,
    goalsDiff: gf - ga,
    group: 'Premier League',
    form,
    status: 'same',
    description: rank === 1 ? 'Promotion - Champions League (League phase)' : null,
    all: { played: w + d + l, win: w, draw: d, lose: l, goals: { for: gf, against: ga } },
    home: null,
    away: null,
    update: '2026-11-20T00:00:00+00:00',
  });
  return [
    {
      league: {
        id: MOCK_LEAGUE_ID,
        name: 'Premier League',
        season: MOCK_SEASON,
        standings: [
          [
            row(1, team(0), 9, 3, 2, 27, 12, 'WWDWL'),
            row(2, team(2), 8, 4, 2, 25, 14, 'DWWWD'),
            row(3, team(1), 6, 3, 5, 19, 18, 'LWDLW'),
            row(4, team(3), 3, 4, 7, 13, 24, 'DLLWD'),
          ],
        ],
      },
    },
  ];
}

export function injuriesResponse(now: Date) {
  const spec = fixtureSpecs(now).find((f) => f.id === MOCK_FIXTURE_IDS.upcomingSoon);
  if (!spec) return [];
  return [
    {
      player: { id: 972_001, name: 'R. Midfielder', photo: null, type: 'Missing Fixture', reason: 'Hamstring Injury' },
      team: teamRef(spec.home),
      fixture: { id: spec.id, timezone: 'UTC', date: spec.kickoff.toISOString(), timestamp: Math.floor(spec.kickoff.getTime() / 1000) },
      league: { id: MOCK_LEAGUE_ID, season: MOCK_SEASON, name: 'Premier League' },
    },
    {
      player: { id: 973_001, name: 'E. Defender', photo: null, type: 'Questionable', reason: null },
      team: teamRef(spec.away),
      fixture: { id: spec.id, timezone: 'UTC', date: spec.kickoff.toISOString(), timestamp: Math.floor(spec.kickoff.getTime() / 1000) },
      league: { id: MOCK_LEAGUE_ID, season: MOCK_SEASON, name: 'Premier League' },
    },
  ];
}
