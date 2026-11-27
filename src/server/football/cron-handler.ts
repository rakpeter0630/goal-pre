import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { FOOTBALL_SYNC_JOBS, type FootballSyncJobName } from '@/application/ingestion/football-sync-service';
import type { SyncRunReport } from '@/application/ingestion/sync-runner';

export interface CronHandlerDeps {
  readonly cronSecret: string;
  readonly runJob: (job: FootballSyncJobName) => Promise<SyncRunReport>;
}

function isAuthorized(request: Request, secret: string): boolean {
  const header = request.headers.get('authorization') ?? '';
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function isJobName(value: string | null): value is FootballSyncJobName {
  return value !== null && (FOOTBALL_SYNC_JOBS as readonly string[]).includes(value);
}

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/**
 * GET /api/cron/football-sync?job=<name>
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET`.
 */
export async function handleFootballSyncCron(request: Request, deps: CronHandlerDeps): Promise<Response> {
  if (!isAuthorized(request, deps.cronSecret)) return json({ error: 'unauthorized' }, 401);

  const job = new URL(request.url).searchParams.get('job');
  if (!isJobName(job)) return json({ error: 'unknown job', jobs: FOOTBALL_SYNC_JOBS }, 400);

  const report = await deps.runJob(job);
  // 502 marks the cron invocation as failed in Vercel; partial runs are still 200.
  return json(report, report.status === 'failed' ? 502 : 200);
}
