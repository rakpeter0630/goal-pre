import { describe, expect, it, vi } from 'vitest';
import { ProviderError } from '@/application/errors/provider-error';
import type { SyncRunReport } from '@/application/ingestion/sync-runner';
import { parseServerEnv } from '@/config/env.server';
import { LayeredCache } from '@/infrastructure/cache/layered-cache';
import { MemoryCache } from '@/infrastructure/cache/memory-cache';
import { backoffDelay, DEFAULT_RETRY_POLICY, withRetry } from '@/infrastructure/http/retry';
import { MemoryRequestBudget } from '@/infrastructure/rate-limit/memory-request-budget';
import { slugify, teamSlug } from '@/infrastructure/supabase/football-data-repository';
import { handleFootballSyncCron } from '@/server/football/cron-handler';

describe('withRetry', () => {
  const transient = () => new ProviderError('server_error', 'boom', { provider: 'api-football' });

  it('retries only retryable provider errors', async () => {
    const sleep = vi.fn(async (_ms: number) => undefined);
    const op = vi.fn().mockRejectedValueOnce(transient()).mockResolvedValue('ok');
    await expect(withRetry(op, DEFAULT_RETRY_POLICY, { sleep })).resolves.toBe('ok');
    expect(op).toHaveBeenCalledTimes(2);

    const fatal = vi.fn().mockRejectedValue(new ProviderError('auth', 'no', { provider: 'api-football' }));
    await expect(withRetry(fatal, DEFAULT_RETRY_POLICY, { sleep })).rejects.toMatchObject({ code: 'auth' });
    expect(fatal).toHaveBeenCalledTimes(1);

    const plain = vi.fn().mockRejectedValue(new Error('bug'));
    await expect(withRetry(plain, DEFAULT_RETRY_POLICY, { sleep })).rejects.toThrow('bug');
    expect(plain).toHaveBeenCalledTimes(1);
  });

  it('uses capped exponential backoff with jitter', () => {
    const policy = { ...DEFAULT_RETRY_POLICY, baseDelayMs: 1000, maxDelayMs: 3000 };
    expect(backoffDelay(1, policy, () => 0)).toBe(500);
    expect(backoffDelay(2, policy, () => 1)).toBe(2000);
    expect(backoffDelay(5, policy, () => 1)).toBe(3000);
  });
});

describe('MemoryRequestBudget', () => {
  it('resets the daily window at 00:00 UTC and enforces the per-minute limit', async () => {
    let now = Date.parse('2026-11-27T23:59:00Z');
    const budget = new MemoryRequestBudget({ dailyLimit: 3, perMinuteLimit: 2 }, () => now);

    await budget.tryConsume('api-football', 'critical');
    await budget.tryConsume('api-football', 'critical');
    await expect(budget.tryConsume('api-football', 'critical')).resolves.toMatchObject({ allowed: false, reason: 'minute_limit', retryAfterSeconds: 60 });

    now += 60_000; // next minute, next UTC day
    await expect(budget.tryConsume('api-football', 'critical')).resolves.toMatchObject({ allowed: true, usedToday: 1 });
  });
});

describe('LayeredCache', () => {
  it('falls back to a miss when the shared tier fails', async () => {
    const shared = { get: vi.fn().mockRejectedValue(new Error('down')), set: vi.fn().mockRejectedValue(new Error('down')), delete: vi.fn() };
    const cache = new LayeredCache(new MemoryCache(), shared);
    await expect(cache.get('k')).resolves.toBeUndefined();
    await cache.set('k', 1, 600);
    await expect(cache.get('k')).resolves.toBe(1); // served by the local tier
  });
});

describe('team slugs', () => {
  it('are URL-safe, accent-free and unique per provider id', () => {
    expect(slugify('Atlético Madrid')).toBe('atletico-madrid');
    expect(slugify('1. FC Köln')).toBe('1-fc-koln');
    expect(slugify('***')).toBe('team');
    expect(teamSlug({ externalId: '42', name: 'Nacional', logoUrl: null })).toBe('nacional-42');
  });
});

describe('parseServerEnv', () => {
  // Dummy values for schema validation only. check-secrets: allow
  const base = { NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-secret-value', CRON_SECRET: 'a-long-cron-secret-value' }; // check-secrets: allow

  it('defaults to the mock provider with a 100/day limit', () => {
    expect(parseServerEnv(base)).toMatchObject({ FOOTBALL_DATA_PROVIDER: 'mock', API_FOOTBALL_DAILY_LIMIT: 100, API_FOOTBALL_PER_MINUTE_LIMIT: 10 });
  });

  it('requires an API key for the real provider and forbids the mock in production', () => {
    expect(() => parseServerEnv({ ...base, FOOTBALL_DATA_PROVIDER: 'api-football' })).toThrow('API_FOOTBALL_KEY');
    expect(() => parseServerEnv({ ...base, VERCEL_ENV: 'production' })).toThrow('mock provider cannot be used in production');
  });

  it('never echoes secret values in validation errors', () => {
    try {
      parseServerEnv({ ...base, CRON_SECRET: 'short', API_FOOTBALL_BASE_URL: 'not-a-url' });
      throw new Error('expected failure');
    } catch (error) {
      expect(String(error)).not.toContain('service-secret-value');
      expect(String(error)).not.toContain('short');
    }
  });
});

describe('handleFootballSyncCron', () => {
  const secret = 'a-long-cron-secret-value';
  const report = (status: SyncRunReport['status']): SyncRunReport => ({
    runId: 'r1', jobName: 'sync-fixtures', status, durationMs: 1, requestCount: 1, cacheHits: 0,
    recordsFetched: 0, recordsInserted: 0, recordsUpdated: 0, recordsFailed: 0, quotaRemaining: null, errorMessage: null,
  });
  const request = (job: string, auth?: string) =>
    new Request(`https://app.example/api/cron/football-sync?job=${job}`, auth ? { headers: { authorization: auth } } : {});

  it('rejects requests without the cron secret', async () => {
    const runJob = vi.fn();
    expect((await handleFootballSyncCron(request('sync-fixtures'), { cronSecret: secret, runJob })).status).toBe(401);
    expect((await handleFootballSyncCron(request('sync-fixtures', 'Bearer wrong'), { cronSecret: secret, runJob })).status).toBe(401);
    expect(runJob).not.toHaveBeenCalled();
  });

  it('validates the job name and maps failed runs to 502', async () => {
    const auth = `Bearer ${secret}`;
    expect((await handleFootballSyncCron(request('drop-tables', auth), { cronSecret: secret, runJob: vi.fn() })).status).toBe(400);

    const ok = await handleFootballSyncCron(request('sync-fixtures', auth), { cronSecret: secret, runJob: async () => report('partial') });
    expect(ok.status).toBe(200);
    const failed = await handleFootballSyncCron(request('sync-fixtures', auth), { cronSecret: secret, runJob: async () => report('failed') });
    expect(failed.status).toBe(502);
  });
});
