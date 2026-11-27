import { describe, expect, it } from 'vitest';
import { FootballSyncService } from '@/application/ingestion/football-sync-service';
import { SyncRunner } from '@/application/ingestion/sync-runner';
import type { ActiveLeague } from '@/application/ports/football-data-repository';
import { MemoryCache } from '@/infrastructure/cache/memory-cache';
import { ApiFootballClient } from '@/infrastructure/providers/api-football/client';
import { ApiFootballProvider } from '@/infrastructure/providers/api-football/provider';
import { createMockApiFootballTransport, MockFootballDataProvider } from '@/infrastructure/providers/mock/mock-provider';
import { MOCK_FIXTURE_IDS } from '@/infrastructure/providers/mock/sample-data';
import { MemoryRequestBudget } from '@/infrastructure/rate-limit/memory-request-budget';
import { InMemoryFootballDataRepository, InMemorySyncLogRepository } from '../../support/in-memory-repositories';

const NOW = new Date('2026-11-27T12:00:00Z');
const EPL: ActiveLeague = { leagueId: 'league-epl', leagueExternalId: '39', name: 'Premier League', currentSeason: { id: 'season-epl-2026', year: 2026 } };

function setup(options: { leagues?: ActiveLeague[]; dailyLimit?: number } = {}) {
  const provider =
    options.dailyLimit === undefined
      ? new MockFootballDataProvider({ now: () => NOW })
      : new ApiFootballProvider({
          client: new ApiFootballClient({
            apiKey: 'k',
            transport: createMockApiFootballTransport({ now: () => NOW }),
            cache: new MemoryCache(),
            budget: new MemoryRequestBudget({ dailyLimit: options.dailyLimit, perMinuteLimit: 100 }),
          }),
        });
  const repository = new InMemoryFootballDataRepository(options.leagues ?? [EPL]);
  const logs = new InMemorySyncLogRepository();
  let tick = NOW.getTime();
  const clock = () => new Date((tick += 250));
  const service = new FootballSyncService({ provider, repository, runner: new SyncRunner(logs, provider, undefined, clock), clock: () => NOW });
  return { service, repository, logs };
}

const cron = { triggeredBy: 'cron' } as const;
// The sample data includes a match 6 days ago; the default 3-day window would exclude it.
const WEEK = { daysBack: 7 };

describe('FootballSyncService', () => {
  it('syncs seasons and writes one successful sync log', async () => {
    const { service, repository, logs } = setup();
    const report = await service.syncLeagues(cron, { seasonsBack: 1 });

    expect(report).toMatchObject({ status: 'success', requestCount: 1, recordsInserted: 2, recordsFailed: 0 });
    expect([...repository.seasons.keys()].sort()).toEqual(['39:2025', '39:2026']);

    const run = logs.only();
    expect(run.start).toMatchObject({ provider: 'api-football', jobName: 'sync-leagues', triggeredBy: 'cron' });
    expect(run.completion).toMatchObject({ status: 'success', requestCount: 1, recordsFetched: 1, durationMs: 250, errorMessage: null });
  });

  it('syncs fixtures with results and counts inserts vs updates across runs', async () => {
    const { service, repository } = setup();
    const first = await service.syncFixtures(cron, WEEK);
    expect(first).toMatchObject({ status: 'success', recordsFetched: 4, recordsInserted: 6 }); // 4 fixtures + 2 results
    expect(repository.results.get(String(MOCK_FIXTURE_IDS.finishedWithStats))?.regulationTime).toEqual({ home: 2, away: 1 });
    expect(repository.fixtures.get(String(MOCK_FIXTURE_IDS.upcomingSoon))).toMatchObject({ leagueId: 'league-epl', seasonId: 'season-epl-2026', result: null });

    const second = await service.syncFixtures(cron, WEEK);
    expect(second).toMatchObject({ recordsInserted: 0, recordsUpdated: 6, requestCount: 0, cacheHits: 1 });
  });

  it('fetches statistics only for finished fixtures that still need them', async () => {
    const { service, repository, logs } = setup();
    await service.syncFixtures(cron, WEEK);
    const report = await service.syncMatchDetails(cron, { lookbackDays: 7 });

    expect(report).toMatchObject({ status: 'success', requestCount: 1 });
    expect(repository.statistics.size).toBe(2);
    expect([...repository.fixtures.values()].filter((f) => f.detailsSynced).map((f) => f.externalId).sort()).toEqual(
      [MOCK_FIXTURE_IDS.finishedWithStats, MOCK_FIXTURE_IDS.finishedWithoutStats].map(String).sort(),
    );
    const completion = [...logs.runs.values()][1]?.completion;
    expect(completion?.metadata).toMatchObject({ pendingFixtures: 2, fixturesWithoutStatistics: 1 });

    const again = await service.syncMatchDetails(cron, { lookbackDays: 7 });
    expect(again.requestCount).toBe(0);
  });

  it('marks a run partial when a league has no current season', async () => {
    const { service, logs } = setup({ leagues: [EPL, { leagueId: 'x', leagueExternalId: '140', name: 'La Liga', currentSeason: null }] });
    const report = await service.syncTeams(cron);
    expect(report.status).toBe('partial');
    expect(report.errorMessage).toContain('No current season');
    expect(logs.only().completion?.errorDetails).toMatchObject({ issues: [{ scope: 'La Liga' }] });
  });

  it('stops at the daily quota and records a partial run', async () => {
    const leagues = ['39', '140', '78'].map((id) => ({ ...EPL, leagueId: `l-${id}`, leagueExternalId: id, name: `League ${id}` }));
    const { service, logs } = setup({ leagues, dailyLimit: 1 });
    const report = await service.syncFixtures(cron, WEEK);

    expect(report).toMatchObject({ status: 'partial', requestCount: 1 });
    const details = logs.only().completion?.errorDetails as { issues: { scope: string; code?: string }[] };
    expect(details.issues).toEqual([expect.objectContaining({ scope: 'League 140', code: 'quota_exhausted' })]);
  });

  it('records a failed run when the job cannot start its work', async () => {
    const { service, repository, logs } = setup();
    repository.failListLeagues = new Error('database unavailable');
    const report = await service.run('sync-fixtures', { triggeredBy: 'admin', triggeredByUserId: 'user-1' });

    expect(report).toMatchObject({ status: 'failed', errorMessage: 'database unavailable' });
    expect(logs.only().start).toMatchObject({ triggeredBy: 'admin', triggeredByUserId: 'user-1' });
    expect(logs.only().completion?.status).toBe('failed');
  });
});
