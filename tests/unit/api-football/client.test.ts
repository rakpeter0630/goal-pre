import { describe, expect, it, vi } from 'vitest';
import { ProviderError } from '@/application/errors/provider-error';
import type { RequestBudget } from '@/application/ports/request-budget';
import { MemoryCache } from '@/infrastructure/cache/memory-cache';
import { ApiFootballClient, buildCacheKey, type ApiFootballClientConfig } from '@/infrastructure/providers/api-football/client';
import { MemoryRequestBudget } from '@/infrastructure/rate-limit/memory-request-budget';
import { envelope, errorEnvelope } from '../../support/api-football-payloads';
import { FakeTransport, type FakeReply } from '../../support/fake-transport';

const API_KEY = 'secret-test-key-123';
const OPTS = { ttlSeconds: 60, priority: 'normal' } as const;

function setup(replies: FakeReply[], overrides: Partial<ApiFootballClientConfig> = {}) {
  const fake = new FakeTransport(...replies);
  const sleep = vi.fn(async (_ms: number) => undefined);
  const budget = new MemoryRequestBudget({ dailyLimit: 100, perMinuteLimit: 100 });
  const client = new ApiFootballClient({
    apiKey: API_KEY,
    cache: new MemoryCache(),
    budget,
    transport: fake.transport,
    retryHooks: { sleep, random: () => 0.5 },
    ...overrides,
  });
  return { client, fake, sleep, budget };
}

async function expectProviderError(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderError);
    return error as ProviderError;
  }
  throw new Error('expected a ProviderError');
}

describe('ApiFootballClient request', () => {
  it('sends the key only as a header and builds a sorted query string', async () => {
    const { client, fake } = setup([{ body: envelope([{ a: 1 }]) }]);
    const result = await client.get('/fixtures', { season: 2026, league: 39, status: undefined }, OPTS);

    expect(result.response).toEqual([{ a: 1 }]);
    expect(fake.requests).toHaveLength(1);
    const request = fake.requests[0]!;
    expect(request.url).toBe('https://v3.football.api-sports.io/fixtures?league=39&season=2026');
    expect(request.headers['x-apisports-key']).toBe(API_KEY);
    expect(request.url).not.toContain(API_KEY);
  });

  it('never puts the API key in cache keys', () => {
    expect(buildCacheKey('/teams', { league: 39, season: 2026 })).toBe('api-football:v1:/teams?league=39&season=2026');
  });

  it('refuses to start without an API key', () => {
    expect(() => setup([], { apiKey: '' })).toThrow('API key');
  });
});

describe('ApiFootballClient caching', () => {
  it('serves repeated requests from cache without spending budget', async () => {
    const { client, fake } = setup([{ body: envelope([1]) }]);
    await client.get('/teams', { league: 39, season: 2026 }, OPTS);
    await client.get('/teams', { season: 2026, league: 39 }, OPTS);

    expect(fake.requests).toHaveLength(1);
    expect(client.metrics()).toEqual({ requests: 1, cacheHits: 1, quotaRemaining: null });
  });

  it('bypasses the cache with forceRefresh', async () => {
    const { client, fake } = setup([{ body: envelope([1]) }]);
    await client.get('/teams', { league: 39 }, OPTS);
    await client.get('/teams', { league: 39 }, { ...OPTS, forceRefresh: true });
    expect(fake.requests).toHaveLength(2);
  });

  it('expires entries after their TTL', async () => {
    let now = 0;
    const { client, fake } = setup([{ body: envelope([1]) }], { cache: new MemoryCache(() => now) });
    await client.get('/teams', { league: 39 }, { ...OPTS, ttlSeconds: 10 });
    now = 11_000;
    await client.get('/teams', { league: 39 }, { ...OPTS, ttlSeconds: 10 });
    expect(fake.requests).toHaveLength(2);
  });

  it('does not cache error responses', async () => {
    const { client, fake } = setup([{ body: errorEnvelope({ plan: 'nope' }) }, { body: envelope([1]) }]);
    await expectProviderError(client.get('/standings', { league: 39 }, OPTS));
    await client.get('/standings', { league: 39 }, OPTS);
    expect(fake.requests).toHaveLength(2);
  });

  it('degrades to a live request when the cache fails', async () => {
    const brokenCache = {
      get: async () => {
        throw new Error('cache down');
      },
      set: async () => {
        throw new Error('cache down');
      },
      delete: async () => undefined,
    };
    const { client } = setup([{ body: envelope([1]) }], { cache: brokenCache });
    await expect(client.get('/teams', {}, OPTS)).resolves.toMatchObject({ response: [1] });
  });
});

describe('ApiFootballClient request budget', () => {
  it('stops before sending once the daily limit is reached', async () => {
    const budget = new MemoryRequestBudget({ dailyLimit: 2, perMinuteLimit: 100 });
    const { client, fake } = setup([{ body: envelope([]) }], { budget });

    await client.get('/teams', { a: 1 }, { ...OPTS, priority: 'critical' });
    await client.get('/teams', { a: 2 }, { ...OPTS, priority: 'critical' });
    const error = await expectProviderError(client.get('/teams', { a: 3 }, { ...OPTS, priority: 'critical' }));

    expect(error.code).toBe('quota_exhausted');
    expect(error.retryable).toBe(false);
    expect(fake.requests).toHaveLength(2);
  });

  it('reserves budget for higher priorities', async () => {
    const budget = new MemoryRequestBudget({ dailyLimit: 10, perMinuteLimit: 100 });
    const { client } = setup([{ body: envelope([]) }], { budget });

    for (let i = 0; i < 6; i++) await client.get('/teams', { i }, { ...OPTS, priority: 'low' });
    const error = await expectProviderError(client.get('/teams', { i: 6 }, { ...OPTS, priority: 'low' }));
    expect(error.code).toBe('quota_exhausted');
    await expect(client.get('/teams', { i: 7 }, { ...OPTS, priority: 'critical' })).resolves.toBeDefined();
  });

  it('records the remaining quota reported by the provider', async () => {
    const budget = new MemoryRequestBudget({ dailyLimit: 100, perMinuteLimit: 100 });
    const { client } = setup([{ body: envelope([]), headers: { 'x-ratelimit-requests-remaining': '3' } }], { budget });

    await client.get('/teams', {}, OPTS);
    expect(client.metrics().quotaRemaining).toBe(3);
    // Provider says 97 used today: only 3 critical requests remain.
    await expect(budget.tryConsume('api-football', 'critical')).resolves.toMatchObject({ allowed: true, usedToday: 98 });
  });

  it('turns a per-minute limit into a retryable rate limit', async () => {
    const budget: RequestBudget = {
      tryConsume: vi
        .fn()
        .mockResolvedValueOnce({ allowed: false, reason: 'minute_limit', usedToday: 5, dailyLimit: 100, retryAfterSeconds: 2 })
        .mockResolvedValue({ allowed: true, usedToday: 6, dailyLimit: 100 }),
      reportProviderRemaining: vi.fn(async () => undefined),
    };
    const { client, sleep } = setup([{ body: envelope([]) }], { budget });
    await client.get('/teams', {}, OPTS);
    expect(sleep).toHaveBeenCalledWith(2000);
  });
});

describe('ApiFootballClient errors and retries', () => {
  it.each([
    [{ token: 'Error/Missing application key' }, 'auth'],
    [{ plan: 'Free plans do not have access to this season' }, 'plan_restricted'],
    [{ requests: 'You have reached the request limit for the day' }, 'quota_exhausted'],
    [{ bug: 'Something odd' }, 'api_error'],
  ] as const)('classifies body errors %o as %s without retrying', async (errors, code) => {
    const { client, fake } = setup([{ body: errorEnvelope(errors) }]);
    const error = await expectProviderError(client.get('/fixtures', {}, OPTS));
    expect(error.code).toBe(code);
    expect(fake.requests).toHaveLength(1);
  });

  it('retries a provider rateLimit body error', async () => {
    const { client, fake, sleep } = setup([{ body: errorEnvelope({ rateLimit: 'Too many requests' }) }, { body: envelope([1]) }]);
    await client.get('/fixtures', {}, OPTS);
    expect(fake.requests).toHaveLength(2);
    expect(sleep).toHaveBeenCalledWith(10_000);
  });

  it('retries 5xx responses with backoff and then succeeds', async () => {
    const { client, fake, sleep } = setup([{ status: 503, body: {} }, { status: 500, body: {} }, { body: envelope([1]) }]);
    await expect(client.get('/fixtures', {}, OPTS)).resolves.toMatchObject({ response: [1] });
    expect(fake.requests).toHaveLength(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([375, 750]);
    expect(client.metrics().requests).toBe(3);
  });

  it('gives up after the maximum number of attempts', async () => {
    const { client, fake } = setup([{ throws: new TypeError('fetch failed') }]);
    const error = await expectProviderError(client.get('/fixtures', {}, OPTS));
    expect(error.code).toBe('network');
    expect(fake.requests).toHaveLength(3);
  });

  it('honours Retry-After on HTTP 429', async () => {
    const { client, sleep } = setup([{ status: 429, body: {}, headers: { 'retry-after': '3' } }, { body: envelope([]) }]);
    await client.get('/fixtures', {}, OPTS);
    expect(sleep).toHaveBeenCalledWith(3000);
  });

  it('does not retry when the provider asks for a long wait', async () => {
    const { client, fake } = setup([{ status: 429, body: {}, headers: { 'retry-after': '3600' } }]);
    const error = await expectProviderError(client.get('/fixtures', {}, OPTS));
    expect(error.code).toBe('rate_limited');
    expect(fake.requests).toHaveLength(1);
  });

  it('maps 401/403 to auth errors without retrying', async () => {
    const { client, fake } = setup([{ status: 403, body: {} }]);
    expect((await expectProviderError(client.get('/fixtures', {}, OPTS))).code).toBe('auth');
    expect(fake.requests).toHaveLength(1);
  });

  it('times out hanging requests', async () => {
    const { client, fake } = setup([{ hang: true }], { timeoutMs: 10 });
    const error = await expectProviderError(client.get('/fixtures', {}, OPTS));
    expect(error.code).toBe('timeout');
    expect(fake.requests).toHaveLength(3);
  });

  it('rejects invalid JSON and unexpected envelopes', async () => {
    const invalid = setup([{ invalidJson: true }]);
    expect((await expectProviderError(invalid.client.get('/fixtures', {}, OPTS))).code).toBe('invalid_response');

    const shape = setup([{ body: { response: 'nope' } }]);
    expect((await expectProviderError(shape.client.get('/fixtures', {}, OPTS))).code).toBe('invalid_response');
  });

  it('never includes the API key in error messages', async () => {
    const { client } = setup([{ body: errorEnvelope({ token: 'bad key' }) }]);
    const error = await expectProviderError(client.get('/fixtures', {}, OPTS));
    expect(JSON.stringify({ message: error.message, details: error.details })).not.toContain(API_KEY);
  });
});
