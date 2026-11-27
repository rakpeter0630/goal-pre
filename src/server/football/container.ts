import 'server-only';

import { FootballSyncService } from '@/application/ingestion/football-sync-service';
import { SyncRunner } from '@/application/ingestion/sync-runner';
import type { FootballDataProvider } from '@/application/ports/football-data-provider';
import type { Logger } from '@/application/ports/logger';
import { getServerEnv, type ServerEnv } from '@/config/env.server';
import { LayeredCache } from '@/infrastructure/cache/layered-cache';
import { MemoryCache } from '@/infrastructure/cache/memory-cache';
import { SupabaseCache } from '@/infrastructure/cache/supabase-cache';
import { createConsoleLogger } from '@/infrastructure/logging/console-logger';
import { ApiFootballClient } from '@/infrastructure/providers/api-football/client';
import { ApiFootballProvider } from '@/infrastructure/providers/api-football/provider';
import { MockFootballDataProvider } from '@/infrastructure/providers/mock/mock-provider';
import { SupabaseRequestBudget } from '@/infrastructure/rate-limit/supabase-request-budget';
import { SupabaseFootballDataRepository } from '@/infrastructure/supabase/football-data-repository';
import { createServiceSupabaseClient, type ServiceSupabaseClient } from '@/infrastructure/supabase/service-client';
import { SupabaseSyncLogRepository } from '@/infrastructure/supabase/sync-log-repository';

/**
 * Composition root for football data. This is the only place that knows which
 * concrete provider, cache and budget are in use. Server code only: React
 * components get football data from the database through server-side queries
 * and never call a provider.
 */
export function createFootballDataProvider(
  env: ServerEnv,
  db: ServiceSupabaseClient,
  logger: Logger,
): FootballDataProvider {
  if (env.FOOTBALL_DATA_PROVIDER === 'mock') {
    logger.warn('using MOCK football data provider (sample data, no external calls)');
    return new MockFootballDataProvider({ logger });
  }

  const apiKey = env.API_FOOTBALL_KEY;
  if (!apiKey) throw new Error('API_FOOTBALL_KEY is not configured');

  const client = new ApiFootballClient({
    apiKey,
    baseUrl: env.API_FOOTBALL_BASE_URL,
    timeoutMs: env.API_FOOTBALL_TIMEOUT_MS,
    cache: new LayeredCache(new MemoryCache(), new SupabaseCache(db, 'api-football'), 60, logger),
    budget: new SupabaseRequestBudget(db, {
      dailyLimit: env.API_FOOTBALL_DAILY_LIMIT,
      perMinuteLimit: env.API_FOOTBALL_PER_MINUTE_LIMIT,
    }),
    logger,
  });
  return new ApiFootballProvider({ client });
}

export function createFootballSyncService(env: ServerEnv = getServerEnv()): FootballSyncService {
  const logger = createConsoleLogger('info', { module: 'football-sync' });
  const db = createServiceSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const provider = createFootballDataProvider(env, db, logger);

  return new FootballSyncService({
    provider,
    repository: new SupabaseFootballDataRepository(db),
    runner: new SyncRunner(new SupabaseSyncLogRepository(db), provider, logger),
  });
}
