import { isProviderError } from '@/application/errors/provider-error';
import type { FootballDataProvider } from '@/application/ports/football-data-provider';
import type { ActiveLeague, FootballDataRepository } from '@/application/ports/football-data-repository';
import type { SyncTrigger } from '@/application/ports/sync-log-repository';
import type { IsoDate } from '@/domain/football/models';
import type { SyncContext, SyncRunReport, SyncRunner } from './sync-runner';

const DAY_MS = 86_400_000;

export const FOOTBALL_SYNC_JOBS = ['sync-leagues', 'sync-teams', 'sync-fixtures', 'sync-match-details'] as const;
export type FootballSyncJobName = (typeof FOOTBALL_SYNC_JOBS)[number];

export interface SyncTriggerInfo {
  readonly triggeredBy: SyncTrigger;
  readonly triggeredByUserId?: string | null;
}

export interface SyncLeaguesParams {
  /** How many past seasons to keep in addition to the current one. */
  readonly seasonsBack?: number;
}

export interface SyncFixturesParams {
  readonly daysBack?: number;
  readonly daysAhead?: number;
}

export interface SyncMatchDetailsParams {
  readonly lookbackDays?: number;
  readonly maxFixtures?: number;
}

export interface FootballSyncDependencies {
  readonly provider: FootballDataProvider;
  readonly repository: FootballDataRepository;
  readonly runner: SyncRunner;
  readonly clock?: () => Date;
}

export function toIsoDate(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

/**
 * Orchestrates provider → database synchronisation. Each public method is one
 * job and produces exactly one `api_sync_logs` row.
 *
 * Budget strategy for a 100 requests/day plan with N active leagues:
 *   sync-leagues        1 request          (daily)
 *   sync-teams          N requests         (weekly)
 *   sync-fixtures       N requests per run (results included; critical priority)
 *   sync-match-details  ceil(M / 20)       (M finished fixtures without stats)
 */
export class FootballSyncService {
  private readonly provider: FootballDataProvider;
  private readonly repository: FootballDataRepository;
  private readonly runner: SyncRunner;
  private readonly clock: () => Date;

  constructor(deps: FootballSyncDependencies) {
    this.provider = deps.provider;
    this.repository = deps.repository;
    this.runner = deps.runner;
    this.clock = deps.clock ?? (() => new Date());
  }

  run(job: FootballSyncJobName, trigger: SyncTriggerInfo, params: Readonly<Record<string, number>> = {}): Promise<SyncRunReport> {
    switch (job) {
      case 'sync-leagues':
        return this.syncLeagues(trigger, params);
      case 'sync-teams':
        return this.syncTeams(trigger);
      case 'sync-fixtures':
        return this.syncFixtures(trigger, params);
      case 'sync-match-details':
        return this.syncMatchDetails(trigger, params);
    }
  }

  /** Seasons (and their coverage) for every active league. */
  syncLeagues(trigger: SyncTriggerInfo, params: SyncLeaguesParams = {}): Promise<SyncRunReport> {
    const seasonsBack = params.seasonsBack ?? 2;
    return this.runner.run({ jobName: 'sync-leagues', ...trigger, params: { seasonsBack } }, async (ctx) => {
      const leagues = await this.repository.listActiveLeagues(this.provider.id);
      if (leagues.length === 0) return;

      const batch = await this.provider.getLeagues({ externalIds: leagues.map((l) => l.leagueExternalId) }, { priority: 'low' });
      ctx.recordFetched(batch.items.length + batch.skipped.length);
      ctx.recordSkipped('leagues', batch.skipped);

      const byExternalId = new Map(batch.items.map((league) => [league.externalId, league]));
      for (const league of leagues) {
        const providerLeague = byExternalId.get(league.leagueExternalId);
        if (!providerLeague) {
          ctx.recordIssue(league.name, new Error(`League ${league.leagueExternalId} was not returned by the provider`));
          continue;
        }
        if (providerLeague.seasons.length === 0) {
          ctx.recordIssue(league.name, new Error(`Provider returned no valid seasons for league ${league.leagueExternalId}`));
          continue;
        }
        const currentYear =
          providerLeague.seasons.find((s) => s.isCurrent)?.year ?? Math.max(...providerLeague.seasons.map((s) => s.year));
        const seasons = providerLeague.seasons.filter((s) => s.year >= currentYear - seasonsBack);
        await this.unit(ctx, league.name, async () => {
          ctx.recordUpsert(await this.repository.upsertSeasons(this.provider.id, league.leagueId, seasons));
        });
      }
    });
  }

  /** Teams of the current season for every active league. */
  syncTeams(trigger: SyncTriggerInfo): Promise<SyncRunReport> {
    return this.runner.run({ jobName: 'sync-teams', ...trigger }, async (ctx) => {
      await this.forEachCurrentSeason(ctx, async (league, season) => {
        const batch = await this.provider.getTeams({ leagueExternalId: league.leagueExternalId, year: season.year }, { priority: 'low' });
        ctx.recordFetched(batch.items.length + batch.skipped.length);
        ctx.recordSkipped(league.name, batch.skipped);
        ctx.recordUpsert(await this.repository.upsertTeams(this.provider.id, batch.items));
      });
    });
  }

  /** Recent and upcoming fixtures, including the results of finished matches. */
  syncFixtures(trigger: SyncTriggerInfo, params: SyncFixturesParams = {}): Promise<SyncRunReport> {
    const daysBack = params.daysBack ?? 3;
    const daysAhead = params.daysAhead ?? 14;
    return this.runner.run({ jobName: 'sync-fixtures', ...trigger, params: { daysBack, daysAhead } }, async (ctx) => {
      const now = this.clock().getTime();
      const range = { from: toIsoDate(new Date(now - daysBack * DAY_MS)), to: toIsoDate(new Date(now + daysAhead * DAY_MS)) };

      await this.forEachCurrentSeason(ctx, async (league, season) => {
        const batch = await this.provider.getFixtures(
          { leagueExternalId: league.leagueExternalId, year: season.year, ...range },
          { priority: 'critical' },
        );
        ctx.recordFetched(batch.items.length + batch.skipped.length);
        ctx.recordSkipped(league.name, batch.skipped);

        const fixtures = batch.items.filter((f) => f.seasonYear === season.year);
        const counts = await this.repository.upsertFixtures(this.provider.id, { leagueId: league.leagueId, seasonId: season.id }, fixtures);
        ctx.recordUpsert(counts);
        ctx.recordUpsert(counts.results);
      });
    });
  }

  /** Statistics (and confirmed results) for recently finished fixtures, 20 per request. */
  syncMatchDetails(trigger: SyncTriggerInfo, params: SyncMatchDetailsParams = {}): Promise<SyncRunReport> {
    const lookbackDays = params.lookbackDays ?? 3;
    const maxFixtures = params.maxFixtures ?? 40;
    return this.runner.run({ jobName: 'sync-match-details', ...trigger, params: { lookbackDays, maxFixtures } }, async (ctx) => {
      const finishedSince = new Date(this.clock().getTime() - lookbackDays * DAY_MS).toISOString();
      const pending = await this.repository.findFixturesNeedingDetails(this.provider.id, { finishedSince, limit: maxFixtures });
      ctx.metadata['pendingFixtures'] = pending.length;
      if (pending.length === 0) return;

      const batch = await this.provider.getFixtureDetails(
        pending.map((f) => f.externalId),
        { priority: 'normal' },
      );
      ctx.recordFetched(batch.items.length + batch.skipped.length);
      ctx.recordSkipped('fixture-details', batch.skipped);

      const counts = await this.repository.upsertFixtureDetails(this.provider.id, batch.items);
      ctx.recordUpsert(counts.results);
      ctx.recordUpsert(counts.statistics);
      ctx.metadata['fixturesWithoutStatistics'] = batch.items.filter((d) => d.statistics.length === 0).length;
    });
  }

  private async forEachCurrentSeason(
    ctx: SyncContext,
    work: (league: ActiveLeague, season: NonNullable<ActiveLeague['currentSeason']>) => Promise<void>,
  ): Promise<void> {
    const leagues = await this.repository.listActiveLeagues(this.provider.id);
    for (const league of leagues) {
      const season = league.currentSeason;
      if (!season) {
        ctx.recordIssue(league.name, new Error('No current season stored; run sync-leagues first'));
        continue;
      }
      const stop = await this.unit(ctx, league.name, () => work(league, season));
      if (stop) break;
    }
  }

  /**
   * Runs one unit of work. Failures are recorded and the job continues, except
   * when the daily quota is exhausted: further units would fail too.
   * @returns true when the job should stop.
   */
  private async unit(ctx: SyncContext, scope: string, work: () => Promise<void>): Promise<boolean> {
    try {
      await work();
      return false;
    } catch (error) {
      ctx.recordIssue(scope, error);
      return isProviderError(error, 'quota_exhausted') || isProviderError(error, 'auth');
    }
  }
}
