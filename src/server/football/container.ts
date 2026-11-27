import 'server-only';

import { randomUUID } from 'node:crypto';
import { JobRunner } from '@/application/jobs/job-runner';
import { IssuePrediction } from '@/application/predictions/issue-prediction';
import { PredictionJobs } from '@/application/predictions/prediction-jobs';
import { SupabasePredictionJobsRepository, SupabaseJobLock } from '@/infrastructure/supabase/prediction-jobs-repository';
import { SupabaseMatchHistoryRepository, SupabasePredictionRepository } from '@/infrastructure/supabase/prediction-repositories';
import { FootballSyncService } from '@/application/ingestion/football-sync-service';
import { INTERNAL_SOURCE, SyncRunner } from '@/application/ingestion/sync-runner';
import type { FootballDataProvider } from '@/application/ports/football-data-provider';
import type { Logger } from '@/application/ports/logger';
import { getServerEnv, type ServerEnv } from '@/config/env.server';
import { LayeredCache } from '@/infrastructure/cache/layered-cache';
import { MemoryCache } from '@/infrastructure/cache/memory-cache';
import { SupabaseCache } from '@/infrastructure/cache/supabase-cache';
import { createConsoleLogger } from '@/infrastructure/logging/console-logger';
import { ApiFootballClient } from '@/infrastructure/providers/api-football/client';
import { ApiFootballProvider } from '@/infrastructure/providers/api-football/provider';
import { FootballDataClient } from '@/infrastructure/providers/football-data/client';
import { FootballDataOrgProvider } from '@/infrastructure/providers/football-data/provider';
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

  // The daily and per-minute limits apply to whichever provider is configured.
  const budget = new SupabaseRequestBudget(db, {
    dailyLimit: env.API_FOOTBALL_DAILY_LIMIT,
    perMinuteLimit: env.API_FOOTBALL_PER_MINUTE_LIMIT,
  });

  if (env.FOOTBALL_DATA_PROVIDER === 'football-data') {
    const apiKey = env.FOOTBALL_DATA_ORG_KEY;
    if (!apiKey) throw new Error('FOOTBALL_DATA_ORG_KEY is not configured');
    const client = new FootballDataClient({
      apiKey,
      timeoutMs: env.API_FOOTBALL_TIMEOUT_MS,
      cache: new LayeredCache(new MemoryCache(), new SupabaseCache(db, 'football-data'), 60, logger),
      budget,
      logger,
    });
    return new FootballDataOrgProvider({ client });
  }

  const apiKey = env.API_FOOTBALL_KEY;
  if (!apiKey) throw new Error('API_FOOTBALL_KEY is not configured');

  const client = new ApiFootballClient({
    apiKey,
    baseUrl: env.API_FOOTBALL_BASE_URL,
    timeoutMs: env.API_FOOTBALL_TIMEOUT_MS,
    cache: new LayeredCache(new MemoryCache(), new SupabaseCache(db, 'api-football'), 60, logger),
    budget,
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

/**
 * Every background job (provider syncs + prediction jobs) behind one lock-aware runner.
 * Used by the GitHub Actions job script and the admin dashboard.
 */
export function createJobRunner(env: ServerEnv = getServerEnv(), holderPrefix = 'app'): JobRunner {
  const logger = createConsoleLogger('info', { module: 'jobs' });
  const db = createServiceSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const provider = createFootballDataProvider(env, db, logger);
  const logs = new SupabaseSyncLogRepository(db);

  const sync = new FootballSyncService({
    provider,
    repository: new SupabaseFootballDataRepository(db),
    runner: new SyncRunner(logs, provider, logger),
  });
  const predictions = new PredictionJobs({
    repository: new SupabasePredictionJobsRepository(db),
    issuer: new IssuePrediction({ history: new SupabaseMatchHistoryRepository(db), predictions: new SupabasePredictionRepository(db) }),
    runner: new SyncRunner(logs, INTERNAL_SOURCE, logger),
  });
  return new JobRunner({ sync, predictions, lock: new SupabaseJobLock(db), holder: `${holderPrefix}:${randomUUID()}` });
}
