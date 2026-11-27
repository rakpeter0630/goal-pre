/**
 * Runs one background job. Used by the GitHub Actions workflows
 * (.github/workflows/scheduled-sync.yml) and for manual runs:
 *
 *   npm run job -- sync-fixtures
 *   npm run job:local -- sync-fixtures --daysBack=300   (loads .env.local; numeric --key=value job parameters)
 *
 * Exit codes: 0 = success / partial / skipped because another run holds the lock,
 *             1 = job failed, 2 = usage or configuration error.
 * Safe to re-run at any time: every job is idempotent.
 */
import { appendFileSync } from 'node:fs';
import { ALL_JOBS, isJobName } from '@/application/jobs/job-runner';
import { getServerEnv } from '@/config/env.server';
import { createJobRunner } from '@/server/football/container';

const job = process.argv[2];
if (!isJobName(job)) {
  console.error(`usage: npm run job -- <${ALL_JOBS.join(' | ')}>`);
  process.exit(2);
}

const inActions = process.env['GITHUB_ACTIONS'] === 'true';
let env;
try {
  env = getServerEnv();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
if (inActions && env.FOOTBALL_DATA_PROVIDER === 'mock') {
  console.error('Refusing to run scheduled jobs with the mock provider: set FOOTBALL_DATA_PROVIDER=football-data or api-football.');
  process.exit(2);
}

const holder = inActions ? `github:${process.env['GITHUB_RUN_ID'] ?? 'run'}-${process.env['GITHUB_RUN_ATTEMPT'] ?? '1'}` : 'cli';
const triggeredBy = process.env['GITHUB_EVENT_NAME'] === 'schedule' ? 'cron' : 'system';

// Optional numeric job parameters, e.g. --daysBack=300 --maxFixtures=40.
const params: Record<string, number> = {};
for (const arg of process.argv.slice(3)) {
  const match = /^--([A-Za-z]+)=(\d+)$/.exec(arg);
  if (!match?.[1] || !match[2]) {
    console.error(`Unrecognised argument "${arg}" (expected --name=<number>)`);
    process.exit(2);
  }
  params[match[1]] = Number(match[2]);
}

const outcome = await createJobRunner(env, holder).run(job, { triggeredBy }, params);

const summary = (lines: string[]) => {
  const file = process.env['GITHUB_STEP_SUMMARY'];
  if (file) appendFileSync(file, `${lines.join('\n')}\n\n`);
};

if (outcome.status === 'locked') {
  console.log(`::notice::${job} skipped: another run currently holds the lock`);
  summary([`### ${job}`, 'Skipped: another run of this job is in progress.']);
  process.exit(0);
}

const r = outcome.report;
console.log(JSON.stringify(r, null, 2));
summary([
  `### ${job}: ${r.status}`,
  '| requests | cache hits | fetched | inserted | updated | failed | quota left | duration |',
  '|---|---|---|---|---|---|---|---|',
  `| ${r.requestCount} | ${r.cacheHits} | ${r.recordsFetched} | ${r.recordsInserted} | ${r.recordsUpdated} | ${r.recordsFailed} | ${r.quotaRemaining ?? '—'} | ${(r.durationMs / 1000).toFixed(1)} s |`,
  r.errorMessage ? `\n> ${r.errorMessage}` : '',
]);

if (r.status === 'failed') {
  console.log(`::error::${job} failed: ${r.errorMessage ?? 'unknown error'} (sync log ${r.runId})`);
  process.exit(1);
}
if (r.status === 'partial') console.log(`::warning::${job} finished partially: ${r.errorMessage ?? ''} (sync log ${r.runId})`);
