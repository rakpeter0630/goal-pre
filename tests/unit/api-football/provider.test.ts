import { describe, expect, it } from 'vitest';
import { ProviderError } from '@/application/errors/provider-error';
import { MemoryCache } from '@/infrastructure/cache/memory-cache';
import { ApiFootballClient } from '@/infrastructure/providers/api-football/client';
import { ApiFootballProvider } from '@/infrastructure/providers/api-football/provider';
import { MemoryRequestBudget } from '@/infrastructure/rate-limit/memory-request-budget';
import { envelope, errorEnvelope, rawFixture, rawStatistics } from '../../support/api-football-payloads';
import { FakeTransport, type FakeReply } from '../../support/fake-transport';

function setup(...replies: FakeReply[]) {
  const fake = new FakeTransport(...replies);
  const client = new ApiFootballClient({
    apiKey: 'k',
    cache: new MemoryCache(),
    budget: new MemoryRequestBudget({ dailyLimit: 100, perMinuteLimit: 100 }),
    transport: fake.transport,
    retryHooks: { sleep: async () => undefined },
  });
  return { provider: new ApiFootballProvider({ client }), fake };
}

const league = (id: number) => ({ league: { id, name: `L${id}`, type: 'League', logo: null }, country: { name: 'X', code: 'XX' }, seasons: [] });
const SEASON = { leagueExternalId: '39', year: 2026 };
const RANGE = { from: '2026-12-01', to: '2026-12-14' };

describe('ApiFootballProvider leagues', () => {
  it('uses a targeted request for a single league', async () => {
    const { provider, fake } = setup({ body: envelope([league(39)]) });
    const batch = await provider.getLeagues({ externalIds: ['39'] });
    expect(fake.urls[0]?.search).toBe('?id=39');
    expect(batch.items.map((l) => l.externalId)).toEqual(['39']);
  });

  it('uses one unfiltered request for several leagues and filters locally', async () => {
    const { provider, fake } = setup({ body: envelope([league(39), league(140), league(999)]) });
    const batch = await provider.getLeagues({ externalIds: ['39', '140', '39'] });
    expect(fake.requests).toHaveLength(1);
    expect(fake.urls[0]?.search).toBe('');
    expect(batch.items.map((l) => l.externalId)).toEqual(['39', '140']);
  });
});

describe('ApiFootballProvider fixtures', () => {
  it.each([
    ['upcoming', 'TBD-NS'],
    ['completed', 'FT-AET-PEN-AWD-WO'],
  ] as const)('filters %s fixtures by provider status codes', async (kind, codes) => {
    const { provider, fake } = setup({ body: envelope([rawFixture()]) });
    const call = kind === 'upcoming' ? provider.getUpcomingFixtures(SEASON, RANGE) : provider.getCompletedFixtures(SEASON, RANGE);
    const batch = await call;

    const params = fake.urls[0]!.searchParams;
    expect(Object.fromEntries(params)).toEqual({ league: '39', season: '2026', from: RANGE.from, to: RANGE.to, status: codes, timezone: 'UTC' });
    expect(batch.items).toHaveLength(1);
  });

  it('fetches all statuses in one request when no filter is given', async () => {
    const { provider, fake } = setup({ body: envelope([rawFixture({ id: 1 }), rawFixture({ id: 2, status: 'NS' })]) });
    const batch = await provider.getFixtures({ ...SEASON, ...RANGE });
    expect(fake.urls[0]?.searchParams.has('status')).toBe(false);
    expect(batch.items.map((f) => f.status)).toEqual(['finished', 'scheduled']);
  });

  it('batches fixture details 20 ids per request and de-duplicates ids', async () => {
    const { provider, fake } = setup({ body: envelope([rawFixture()]) });
    const ids = Array.from({ length: 45 }, (_, i) => String(i + 1));
    await provider.getFixtureDetails([...ids, '1', '2']);

    const sent = fake.urls.map((u) => u.searchParams.get('ids')!.split('-'));
    expect(sent.map((chunk) => chunk.length)).toEqual([20, 20, 5]);
    expect(new Set(sent.flat()).size).toBe(45);
  });
});

describe('ApiFootballProvider optional data', () => {
  it('reports plan restrictions as unavailable instead of throwing', async () => {
    const { provider } = setup({ body: errorEnvelope({ plan: 'Your plan does not include injuries' }) });
    await expect(provider.getInjuries({ fixtureExternalId: '1' })).resolves.toEqual({
      available: false,
      reason: 'plan_restricted',
      message: 'plan: Your plan does not include injuries',
    });
  });

  it('reports competitions without standings as not covered', async () => {
    const { provider } = setup({ body: envelope([]) });
    await expect(provider.getStandings(SEASON)).resolves.toMatchObject({ available: false, reason: 'not_covered' });
  });

  it('still throws errors that are not about plan coverage', async () => {
    const { provider } = setup({ body: errorEnvelope({ requests: 'limit reached' }) });
    await expect(provider.getLineups('1')).rejects.toBeInstanceOf(ProviderError);
  });

  it('follows injury pagination', async () => {
    const injury = (id: number) => ({ player: { id, name: `P${id}`, type: 'Missing Fixture', reason: 'Knee' }, team: { id: 1, name: 'T', logo: null }, fixture: { id: 5, date: null, timestamp: null } });
    const { provider, fake } = setup(
      { body: envelope([injury(1)], { paging: { current: 1, total: 2 } }) },
      { body: envelope([injury(2)], { paging: { current: 2, total: 2 } }) },
    );
    const result = await provider.getInjuries(SEASON);
    expect(fake.urls.map((u) => u.searchParams.get('page'))).toEqual([null, '2']);
    expect(result.available && result.data.items.map((i) => i.playerExternalId)).toEqual(['1', '2']);
  });

  it('returns an empty lineup list when lineups are not announced yet', async () => {
    const { provider } = setup({ body: envelope([]) });
    await expect(provider.getLineups('1')).resolves.toEqual({ available: true, data: [] });
  });

  it('returns match statistics, or not_covered when the provider has none', async () => {
    const withStats = setup({ body: envelope([rawFixture({ statistics: [rawStatistics(1, [['Total Shots', 10]]), rawStatistics(2, [['Total Shots', 4]])] })]) });
    const stats = await withStats.provider.getMatchStatistics('1001');
    expect(stats.available && stats.data.map((s) => s.shots)).toEqual([10, 4]);

    const none = setup({ body: envelope([rawFixture({ statistics: [] })]) });
    await expect(none.provider.getMatchStatistics('1001')).resolves.toMatchObject({ available: false, reason: 'not_covered' });
  });
});
