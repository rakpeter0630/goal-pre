import { describe, expect, it } from 'vitest';
import {
  mapFixtureStatus,
  normalizeBatch,
  normalizeFixture,
  normalizeFixtureDetails,
  normalizeInjury,
  normalizeLeague,
  normalizeLineup,
  normalizeStandings,
  normalizeTeam,
  normalizeTeamStatistics,
  parseMatchday,
  parseStatValue,
  seasonLabel,
} from '@/infrastructure/providers/api-football/normalize';
import { rawFixture, rawStatistics } from '../../support/api-football-payloads';

function value<T>(result: { ok: true; value: T } | { ok: false; skipped: { reason: string } }): T {
  if (!result.ok) throw new Error(`expected ok, got skipped: ${result.skipped.reason}`);
  return result.value;
}

describe('mapFixtureStatus', () => {
  it.each([
    ['NS', 'scheduled'],
    ['TBD', 'scheduled'],
    ['1H', 'live'],
    ['HT', 'live'],
    ['ET', 'live'],
    ['P', 'live'],
    ['INT', 'suspended'],
    ['SUSP', 'suspended'],
    ['FT', 'finished'],
    ['AET', 'finished'],
    ['PEN', 'finished'],
    ['PST', 'postponed'],
    ['CANC', 'cancelled'],
    ['ABD', 'abandoned'],
    ['AWD', 'awarded'],
    ['WO', 'awarded'],
  ])('maps %s to %s', (code, expected) => {
    expect(mapFixtureStatus(code)).toBe(expected);
  });

  it('returns null for unknown codes', () => {
    expect(mapFixtureStatus('XYZ')).toBeNull();
  });
});

describe('normalizeFixture', () => {
  it('normalises a finished fixture', () => {
    const fixture = value(normalizeFixture(rawFixture()));
    expect(fixture).toEqual({
      externalId: '1001',
      leagueExternalId: '39',
      seasonYear: 2026,
      round: 'Regular Season - 14',
      matchday: 14,
      kickoffAt: new Date(1_796_482_800 * 1000).toISOString(),
      status: 'finished',
      providerStatusCode: 'FT',
      elapsedMinutes: 90,
      venueName: 'Example Stadium',
      venueCity: 'Example City',
      referee: 'M. Referee',
      homeTeam: { externalId: '1', name: 'Home FC', logoUrl: 'https://img.example/1.png' },
      awayTeam: { externalId: '2', name: 'Away FC', logoUrl: null },
      result: {
        regulationTime: { home: 2, away: 1 },
        halfTime: { home: 1, away: 0 },
        afterExtraTime: null,
        penalties: null,
      },
    });
  });

  it('falls back to the ISO date when the timestamp is missing', () => {
    const fixture = value(normalizeFixture(rawFixture({ timestamp: null, date: '2026-12-05T17:30:00+01:00' })));
    expect(fixture.kickoffAt).toBe('2026-12-05T16:30:00.000Z');
  });

  it('has no result for a scheduled fixture even if goals are present as nulls', () => {
    const fixture = value(
      normalizeFixture(rawFixture({ status: 'NS', elapsed: null, goals: { home: null, away: null }, halftime: { home: null, away: null } })),
    );
    expect(fixture.status).toBe('scheduled');
    expect(fixture.result).toBeNull();
    expect(fixture.elapsedMinutes).toBeNull();
  });

  it('separates regulation time, extra time and penalties', () => {
    const aet = value(
      normalizeFixture(
        rawFixture({ status: 'AET', goals: { home: 2, away: 1 }, fulltime: { home: 1, away: 1 }, extratime: { home: 1, away: 0 }, halftime: { home: 0, away: 1 } }),
      ),
    );
    expect(aet.result).toEqual({
      regulationTime: { home: 1, away: 1 },
      halfTime: { home: 0, away: 1 },
      afterExtraTime: { home: 2, away: 1 },
      penalties: null,
    });

    const pens = value(
      normalizeFixture(
        rawFixture({ status: 'PEN', goals: { home: 0, away: 0 }, fulltime: { home: 0, away: 0 }, extratime: { home: 0, away: 0 }, halftime: { home: 0, away: 0 }, penalty: { home: 4, away: 3 } }),
      ),
    );
    expect(pens.result?.penalties).toEqual({ home: 4, away: 3 });
    expect(pens.result?.afterExtraTime).toEqual({ home: 0, away: 0 });
  });

  it('does not guess the regulation-time score of an extra-time match', () => {
    const fixture = value(
      normalizeFixture(rawFixture({ status: 'AET', goals: { home: 2, away: 1 }, fulltime: { home: null, away: null } })),
    );
    expect(fixture.status).toBe('finished');
    expect(fixture.result).toBeNull();
  });

  it('drops an inconsistent half-time score instead of storing it', () => {
    const fixture = value(normalizeFixture(rawFixture({ goals: { home: 1, away: 0 }, halftime: { home: 2, away: 0 } })));
    expect(fixture.result?.regulationTime).toEqual({ home: 1, away: 0 });
    expect(fixture.result?.halfTime).toBeNull();
  });

  it('keeps an awarded match without a score as result-less', () => {
    const fixture = value(normalizeFixture(rawFixture({ status: 'AWD', goals: { home: null, away: null }, fulltime: { home: null, away: null } })));
    expect(fixture.status).toBe('awarded');
    expect(fixture.result).toBeNull();
  });

  it('skips fixtures with an unknown status, identical teams or missing fields', () => {
    const unknown = normalizeFixture(rawFixture({ status: 'ZZZ' }));
    expect(unknown).toEqual({ ok: false, skipped: { externalId: '1001', reason: 'unknown fixture status "ZZZ"' } });

    const same = normalizeFixture(rawFixture({ homeId: 5, awayId: 5 }));
    expect(same.ok).toBe(false);

    const broken = rawFixture({ id: 77 });
    delete (broken as { teams?: unknown }).teams;
    const result = normalizeFixture(broken);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.skipped.externalId).toBe('77');
      expect(result.skipped.reason).toContain('teams');
    }
  });

  it('collects skipped items without failing the batch', () => {
    const batch = normalizeBatch([rawFixture({ id: 1 }), rawFixture({ id: 2, status: '??' }), 'garbage'], normalizeFixture);
    expect(batch.items.map((f) => f.externalId)).toEqual(['1']);
    expect(batch.skipped).toHaveLength(2);
    expect(batch.skipped[1]?.externalId).toBeNull();
  });
});

describe('parseMatchday', () => {
  it.each([
    ['Regular Season - 14', 14],
    ['League Stage - 3', 3],
    ['Group A - 2', 2],
    ['Quarter-finals', null],
    ['Round of 16', null],
    [null, null],
  ])('%s → %s', (round, expected) => {
    expect(parseMatchday(round)).toBe(expected);
  });
});

describe('statistics', () => {
  it('parses provider values strictly', () => {
    expect(parseStatValue(12)).toBe(12);
    expect(parseStatValue('12')).toBe(12);
    expect(parseStatValue('58%')).toBe(58);
    expect(parseStatValue('1.84')).toBe(1.84);
    expect(parseStatValue(null)).toBeNull();
    expect(parseStatValue(undefined)).toBeNull();
    expect(parseStatValue('')).toBeNull();
    expect(parseStatValue('n/a')).toBeNull();
    expect(parseStatValue(Number.NaN)).toBeNull();
  });

  it('maps known statistic types and leaves missing ones null (never 0)', () => {
    const stats = value(
      normalizeTeamStatistics(
        rawStatistics(1, [
          ['Shots on Goal', 6],
          ['Total Shots', 15],
          ['Ball Possession', '58%'],
          ['Passes %', '86%'],
          ['expected_goals', '1.84'],
          ['Yellow Cards', 2],
          ['Red Cards', null],
          ['Some New Metric', 3],
        ]),
        '1001',
      ),
    );
    expect(stats).toMatchObject({
      fixtureExternalId: '1001',
      teamExternalId: '1',
      shotsOnTarget: 6,
      shots: 15,
      possessionPct: 58,
      passAccuracyPct: 86,
      expectedGoals: 1.84,
      yellowCards: 2,
      redCards: null,
      corners: null,
      fouls: null,
      saves: null,
    });
  });

  it('rejects impossible values instead of storing them', () => {
    const stats = value(
      normalizeTeamStatistics(
        rawStatistics(1, [
          ['Ball Possession', '140%'],
          ['Corner Kicks', -1],
          ['Fouls', 2.5],
          ['expected_goals', 'abc'],
        ]),
        '1',
      ),
    );
    expect(stats.possessionPct).toBeNull();
    expect(stats.corners).toBeNull();
    expect(stats.fouls).toBeNull();
    expect(stats.expectedGoals).toBeNull();
  });

  it('includes statistics and lineups from fixture details', () => {
    const details = value(
      normalizeFixtureDetails(
        rawFixture({
          statistics: [rawStatistics(1, [['Total Shots', 9]]), rawStatistics(2, [])],
          lineups: [{ team: { id: 1, name: 'Home FC', logo: null }, formation: '4-4-2', coach: { id: 9, name: 'Coach' }, startXI: [], substitutes: [] }],
        }),
      ),
    );
    expect(details.statistics.map((s) => [s.teamExternalId, s.shots])).toEqual([
      ['1', 9],
      ['2', null],
    ]);
    expect(details.lineups[0]?.formation).toBe('4-4-2');
  });

  it('returns empty statistics and lineups when the provider sends none', () => {
    const details = value(normalizeFixtureDetails(rawFixture()));
    expect(details.statistics).toEqual([]);
    expect(details.lineups).toEqual([]);
  });
});

describe('normalizeLeague', () => {
  const raw = {
    league: { id: 2, name: 'UEFA Champions League', type: 'Cup', logo: 'l.png' },
    country: { name: 'World', code: null, flag: null },
    seasons: [
      { year: 2026, start: '2026-07-01', end: '2027-05-29', current: true, coverage: { fixtures: { events: true, lineups: true, statistics_fixtures: false }, standings: true } },
      { year: 2025, start: '2025', end: 'bad', current: false },
      { year: 2024, start: '2024-01-01', end: '2024-12-31', current: false },
    ],
  };

  it('normalises seasons, labels and coverage, dropping invalid seasons', () => {
    const league = value(normalizeLeague(raw));
    expect(league.providerType).toBe('cup');
    expect(league.countryCode).toBeNull();
    expect(league.seasons.map((s) => s.label)).toEqual(['2026/27', '2024']);
    expect(league.seasons[0]?.coverage).toEqual({
      fixtureEvents: true,
      lineups: true,
      fixtureStatistics: false,
      playerStatistics: null,
      standings: true,
      injuries: null,
    });
    expect(league.seasons[1]?.coverage.standings).toBeNull();
  });

  it('builds season labels', () => {
    expect(seasonLabel(2026, '2026-08-15', '2027-05-23')).toBe('2026/27');
    expect(seasonLabel(2099, '2099-08-01', '2100-05-01')).toBe('2099/00');
    expect(seasonLabel(2026, '2026-02-01', '2026-11-30')).toBe('2026');
  });
});

describe('normalizeTeam', () => {
  it('keeps unknown fields null', () => {
    const team = value(
      normalizeTeam({ team: { id: 7, name: ' Example Town ', code: 'ext', country: 'England', founded: null, national: false, logo: '' }, venue: { id: null, name: null, city: null, capacity: null } }),
    );
    expect(team).toEqual({
      externalId: '7',
      name: 'Example Town',
      logoUrl: null,
      code: 'EXT',
      countryName: 'England',
      founded: null,
      isNationalTeam: false,
      venue: null,
    });
  });
});

describe('normalizeStandings', () => {
  const row = (rank: number, teamId: number, group: string, home: unknown = null) => ({
    rank,
    team: { id: teamId, name: `T${teamId}`, logo: null },
    points: 10,
    goalsDiff: 3,
    group,
    form: 'WWDLW',
    description: null,
    all: { played: 5, win: 3, draw: 1, lose: 1, goals: { for: 8, against: 5 } },
    home,
    update: '2026-11-20T00:00:00+00:00',
  });

  it('flattens a single table with group = null', () => {
    const batch = normalizeStandings([{ league: { id: 39, season: 2026, standings: [[row(1, 1, 'Premier League'), row(2, 2, 'Premier League')]] } }]);
    expect(batch.items).toHaveLength(2);
    expect(batch.items[0]).toMatchObject({ rank: 1, group: null, home: null, overall: { played: 5, won: 3, goalsFor: 8 } });
  });

  it('keeps group names for multi-table competitions and reports bad rows', () => {
    const batch = normalizeStandings([
      { league: { id: 2, season: 2026, standings: [[row(1, 1, 'Group A')], [row(1, 3, 'Group B'), { rank: 'x' }]] } },
    ]);
    expect(batch.items.map((s) => s.group)).toEqual(['Group A', 'Group B']);
    expect(batch.skipped).toHaveLength(1);
  });
});

describe('normalizeInjury and normalizeLineup', () => {
  it('normalises an injury with missing reason as null', () => {
    const injury = value(
      normalizeInjury({ player: { id: 5, name: 'P. Player', type: 'Questionable', reason: null }, team: { id: 1, name: 'Home FC', logo: null }, fixture: { id: 1001, date: null, timestamp: 1_796_482_800 } }),
    );
    expect(injury).toMatchObject({ playerExternalId: '5', reason: null, type: 'Questionable', fixtureExternalId: '1001' });
    expect(injury.date).toBe(new Date(1_796_482_800 * 1000).toISOString());
  });

  it('normalises a lineup with unknown formation and coach', () => {
    const lineup = value(
      normalizeLineup(
        { team: { id: 1, name: 'Home FC', logo: null }, formation: null, coach: null, startXI: [{ player: { id: null, name: 'Keeper', number: 1, pos: 'G', grid: null } }], substitutes: null },
        '1001',
      ),
    );
    expect(lineup).toEqual({
      fixtureExternalId: '1001',
      team: { externalId: '1', name: 'Home FC', logoUrl: null },
      formation: null,
      coachName: null,
      startingXI: [{ externalId: null, name: 'Keeper', shirtNumber: 1, position: 'G', grid: null }],
      substitutes: [],
    });
  });
});
