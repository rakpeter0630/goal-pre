import { describe, expect, it } from 'vitest';
import {
  mapMatchStatus,
  normalizeBatch,
  normalizeCompetition,
  normalizeMatch,
  normalizeTeam,
  roundName,
} from '@/infrastructure/providers/football-data/normalize';

function value<T>(result: { ok: true; value: T } | { ok: false; skipped: { reason: string } }): T {
  if (!result.ok) throw new Error(`expected ok, got skipped: ${result.skipped.reason}`);
  return result.value;
}

function rawMatch(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 537785,
    utcDate: '2026-11-28T15:00:00Z',
    status: 'FINISHED',
    matchday: 13,
    stage: 'REGULAR_SEASON',
    group: null,
    competition: { id: 2021, code: 'PL' },
    season: { id: 2403, startDate: '2026-08-15', endDate: '2027-05-23', currentMatchday: 13 },
    homeTeam: { id: 57, name: 'Arsenal FC', crest: 'https://crests.football-data.org/57.png' },
    awayTeam: { id: 61, name: 'Chelsea FC', crest: 'https://crests.football-data.org/61.png' },
    score: { duration: 'REGULAR', fullTime: { home: 2, away: 1 }, halfTime: { home: 1, away: 0 } },
    referees: [{ name: 'Michael Oliver', type: 'REFEREE' }],
    ...overrides,
  };
}

describe('mapMatchStatus', () => {
  it.each([
    ['SCHEDULED', 'scheduled'],
    ['TIMED', 'scheduled'],
    ['IN_PLAY', 'live'],
    ['PAUSED', 'live'],
    ['FINISHED', 'finished'],
    ['POSTPONED', 'postponed'],
    ['SUSPENDED', 'suspended'],
    ['CANCELLED', 'cancelled'],
    ['AWARDED', 'awarded'],
  ])('%s → %s', (code, status) => {
    expect(mapMatchStatus(code)).toBe(status);
  });

  it('returns null for unknown codes', () => {
    expect(mapMatchStatus('XYZ')).toBeNull();
  });
});

describe('normalizeCompetition', () => {
  it('keys the competition by code and keeps only the current season', () => {
    const league = value(
      normalizeCompetition({
        id: 2021,
        name: 'Premier League',
        code: 'PL',
        type: 'LEAGUE',
        emblem: 'https://crests.football-data.org/PL.png',
        area: { name: 'England', code: 'ENG' },
        currentSeason: { id: 2403, startDate: '2026-08-15', endDate: '2027-05-23', currentMatchday: 13 },
      }),
    );
    expect(league).toMatchObject({ externalId: 'PL', providerType: 'league', countryName: 'England', countryCode: 'ENG' });
    expect(league.seasons).toEqual([
      expect.objectContaining({ leagueExternalId: 'PL', year: 2026, label: '2026/27', isCurrent: true }),
    ]);
  });

  it('uses a single-year label for calendar-year seasons', () => {
    const league = value(
      normalizeCompetition({
        id: 2013,
        name: 'Campeonato Brasileiro Série A',
        code: 'BSA',
        type: 'LEAGUE',
        currentSeason: { id: 1, startDate: '2026-04-01', endDate: '2026-12-06' },
      }),
    );
    expect(league.seasons[0]?.label).toBe('2026');
  });
});

describe('normalizeTeam', () => {
  it('maps crest, tla and venue name', () => {
    const team = value(
      normalizeTeam({ id: 57, name: 'Arsenal FC', tla: 'ars', crest: 'https://x/57.png', founded: 1886, venue: 'Emirates Stadium', area: { name: 'England' } }),
    );
    expect(team).toMatchObject({
      externalId: '57',
      code: 'ARS',
      logoUrl: 'https://x/57.png',
      founded: 1886,
      countryName: 'England',
      venue: { externalId: null, name: 'Emirates Stadium', city: null, capacity: null },
    });
  });
});

describe('normalizeMatch', () => {
  it('normalizes a finished regular-time match', () => {
    const fixture = value(normalizeMatch(rawMatch()));
    expect(fixture).toMatchObject({
      externalId: '537785',
      leagueExternalId: 'PL',
      seasonYear: 2026,
      round: 'Regular Season - 13',
      matchday: 13,
      kickoffAt: '2026-11-28T15:00:00.000Z',
      status: 'finished',
      referee: 'Michael Oliver',
      homeTeam: { externalId: '57', name: 'Arsenal FC' },
      awayTeam: { externalId: '61', name: 'Chelsea FC' },
    });
    expect(fixture.result).toEqual({
      regulationTime: { home: 2, away: 1 },
      halfTime: { home: 1, away: 0 },
      afterExtraTime: null,
      penalties: null,
    });
  });

  it('has no result for upcoming matches', () => {
    const fixture = value(normalizeMatch(rawMatch({ status: 'TIMED', score: { duration: 'REGULAR', fullTime: { home: null, away: null } } })));
    expect(fixture.status).toBe('scheduled');
    expect(fixture.result).toBeNull();
  });

  it('uses regularTime for matches decided in extra time', () => {
    const fixture = value(
      normalizeMatch(
        rawMatch({
          stage: 'LAST_16',
          matchday: null,
          score: {
            duration: 'EXTRA_TIME',
            fullTime: { home: 3, away: 2 },
            halfTime: { home: 1, away: 1 },
            regularTime: { home: 2, away: 2 },
            extraTime: { home: 1, away: 0 },
          },
        }),
      ),
    );
    expect(fixture.round).toBe('Last 16');
    expect(fixture.matchday).toBeNull();
    expect(fixture.result).toEqual({
      regulationTime: { home: 2, away: 2 },
      halfTime: { home: 1, away: 1 },
      afterExtraTime: { home: 3, away: 2 },
      penalties: null,
    });
  });

  it('ignores shoot-out goals in fullTime for penalty shoot-outs', () => {
    const fixture = value(
      normalizeMatch(
        rawMatch({
          score: {
            duration: 'PENALTY_SHOOTOUT',
            fullTime: { home: 5, away: 4 },
            halfTime: { home: 0, away: 1 },
            regularTime: { home: 1, away: 1 },
            extraTime: { home: 0, away: 0 },
            penalties: { home: 4, away: 3 },
          },
        }),
      ),
    );
    expect(fixture.result).toEqual({
      regulationTime: { home: 1, away: 1 },
      halfTime: { home: 0, away: 1 },
      afterExtraTime: { home: 1, away: 1 },
      penalties: { home: 4, away: 3 },
    });
  });

  it('returns a null result rather than guessing when regularTime is missing after extra time', () => {
    const fixture = value(normalizeMatch(rawMatch({ score: { duration: 'EXTRA_TIME', fullTime: { home: 3, away: 2 } } })));
    expect(fixture.result).toBeNull();
  });

  it('skips knockout ties whose teams are not known yet', () => {
    const result = normalizeMatch(rawMatch({ status: 'SCHEDULED', homeTeam: { id: null, name: null }, score: null }));
    expect(result).toEqual({ ok: false, skipped: { externalId: '537785', reason: 'participants not known yet' } });
  });

  it('skips unknown statuses and invalid items without failing the batch', () => {
    const batch = normalizeBatch([rawMatch(), rawMatch({ id: 2, status: 'WEIRD' }), { nope: true }], normalizeMatch);
    expect(batch.items).toHaveLength(1);
    expect(batch.skipped).toHaveLength(2);
    expect(batch.skipped[0]).toEqual({ externalId: '2', reason: 'unknown match status "WEIRD"' });
  });
});

describe('roundName', () => {
  it('formats group-stage rounds like API-Football', () => {
    expect(roundName({ stage: 'GROUP_STAGE', group: 'GROUP_A', matchday: 3 })).toBe('Group A - 3');
    expect(roundName({ stage: 'LEAGUE_STAGE', group: null, matchday: 6 })).toBe('League Stage - 6');
    expect(roundName({ stage: null, group: null, matchday: 1 })).toBeNull();
  });
});
