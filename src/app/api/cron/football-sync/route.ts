import { getServerEnv } from '@/config/env.server';
import { createFootballSyncService } from '@/server/football/container';
import { handleFootballSyncCron } from '@/server/football/cron-handler';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  const env = getServerEnv();
  return handleFootballSyncCron(request, {
    cronSecret: env.CRON_SECRET,
    runJob: (job) => createFootballSyncService(env).run(job, { triggeredBy: 'cron' }),
  });
}
