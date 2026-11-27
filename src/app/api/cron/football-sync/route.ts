import { getServerEnv } from '@/config/env.server';
import { createFootballSyncService } from '@/server/football/container';
import { handleFootballSyncCron } from '@/server/football/cron-handler';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Optional HTTP trigger (scheduled syncs run in GitHub Actions; see docs/OPERATIONS.md).
 * Answers 404 unless CRON_SECRET is configured. That check happens before any other
 * configuration is read, so a website deployed without server keys stays inert here.
 */
export async function GET(request: Request): Promise<Response> {
  if (!process.env['CRON_SECRET']) return new Response('Not found', { status: 404 });
  const env = getServerEnv();
  return handleFootballSyncCron(request, {
    cronSecret: env.CRON_SECRET ?? '',
    runJob: (job) => createFootballSyncService(env).run(job, { triggeredBy: 'cron' }),
  });
}
