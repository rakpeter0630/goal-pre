import { afterEach, describe, expect, it, vi } from 'vitest';
import { MockFootballDataProvider } from '@/infrastructure/providers/mock/mock-provider';
import { MOCK_FIXTURE_IDS, MOCK_LEAGUE_ID, MOCK_SEASON } from '@/infrastructure/providers/mock/sample-data';

const NOW = new Date('2026-11-27T12:00:00Z');
const SEASON = { leagueExternalId: String(MOCK_LEAGUE_ID), year: MOCK_SEASON };
const RANGE = { from: '2026-11-01', to: '2026-12-31' };
const provider = (options: ConstructorParameters<typeof MockFootballDataProvider>[0] = {}) =>
  new MockFootballDataProvider({ now: () => NOW, ...options });

afterEach(() => vi.restoreAllMocks());

describe('MockFootballDataProvider', () => {
  it('never touches the network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const p = provider();
    await p.getLeagues({});
    await p.getTeams(SEASON);
    await p.getFixtures({ ...SEASON, ...RANGE });
    await p.getStandings(SEASON);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns leagues, seasons and teams in the internal format', async () => {
    const p = provider();
    const leagues = await p.getLeagues({ externalIds: ['39'] });
    expect(leagues.items[0]?.seasons.find((s) => s.isCurrent)?.label).toBe('2026/27');

    const teams = await p.getTeams(SEASON);
    expect(teams.items).toHaveLength(4);
    expect(teams.skipped).toEqual([]);
    const westvale = teams.items.find((t) => t.name === 'Westvale Rovers');
    expect(westvale).toMatchObject({ code: null, founded: null, venue: null });
  });

  it('places fixtures around "now" and filters upcoming vs completed', async () => {
    const p = provider();
    const upcoming = await p.getUpcomingFixtures(SEASON, RANGE);
    const completed = await p.getCompletedFixtures(SEASON, RANGE);

    expect(upcoming.items.every((f) => f.status === 'scheduled' && f.kickoffAt > NOW.toISOString() && f.result === null)).toBe(true);
    expect(completed.items.map((f) => f.externalId).sort()).toEqual(
      [MOCK_FIXTURE_IDS.finishedWithStats, MOCK_FIXTURE_IDS.finishedWithoutStats].map(String).sort(),
    );
    expect(completed.items.every((f) => f.result !== null)).toBe(true);
  });

  it('keeps missing statistics as null and a match without stats as unavailable', async () => {
    const p = provider();
    const stats = await p.getMatchStatistics(String(MOCK_FIXTURE_IDS.finishedWithStats));
    if (!stats.available) throw new Error('expected statistics');
    const [home, away] = stats.data;
    expect(home?.expectedGoals).toBe(1.84);
    expect(home?.redCards).toBeNull();
    expect(away?.expectedGoals).toBeNull();
    expect(away?.offsides).toBeNull();

    const none = await p.getMatchStatistics(String(MOCK_FIXTURE_IDS.finishedWithoutStats));
    expect(none).toMatchObject({ available: false, reason: 'not_covered' });
  });

  it('serves standings, injuries and lineups', async () => {
    const p = provider();
    const standings = await p.getStandings(SEASON);
    expect(standings.available && standings.data.items.map((s) => s.rank)).toEqual([1, 2, 3, 4]);

    const injuries = await p.getInjuries({ fixtureExternalId: String(MOCK_FIXTURE_IDS.upcomingSoon) });
    expect(injuries.available && injuries.data.items.map((i) => i.reason)).toEqual(['Hamstring Injury', null]);

    const lineups = await p.getLineups(String(MOCK_FIXTURE_IDS.finishedWithStats));
    expect(lineups.available && lineups.data[0]?.startingXI).toHaveLength(11);
    expect(lineups.available && lineups.data[1]).toMatchObject({ formation: null, coachName: null });
  });

  it('can simulate plan restrictions', async () => {
    const p = provider({ planRestricted: ['injuries', 'lineups'] });
    await expect(p.getInjuries(SEASON)).resolves.toMatchObject({ available: false, reason: 'plan_restricted' });
    await expect(p.getLineups('1')).resolves.toMatchObject({ available: false, reason: 'plan_restricted' });
    await expect(p.getStandings(SEASON)).resolves.toMatchObject({ available: true });
  });
});
