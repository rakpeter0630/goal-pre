import type { Metadata } from 'next';
import Link from 'next/link';
import { getAdminDashboard } from '@/application/views/queries';
import { JobButton } from '@/components/admin/action-forms';
import { JOB_INFO } from '@/components/admin/jobs';
import { LocalTime } from '@/components/football/local-time';
import { EmptyState, StatTile } from '@/components/football/primitives';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getWebEnv } from '@/config/env.web';
import { percent, relativeTime } from '@/lib/format';
import { getAdminRepository } from '@/server/admin-data';
import { getNow, getTables } from '@/server/data';

export const metadata: Metadata = { title: { absolute: 'Overview · Admin · GoalPredict' } };
export const maxDuration = 60;

const STATUS_VARIANT = { success: 'default', partial: 'warning', failed: 'live', running: 'info' } as const;

export default async function AdminOverviewPage() {
  const now = getNow();
  const env = getWebEnv();
  const [t, repo] = await Promise.all([getTables(), getAdminRepository()]);
  const [view, usage, locks] = await Promise.all([
    getAdminDashboard(t, t, { now, dailyLimit: env.API_FOOTBALL_DAILY_LIMIT }),
    repo ? repo.apiUsage(14) : Promise.resolve([]),
    repo ? repo.activeLocks() : Promise.resolve([]),
  ]);
  const weekAgo = now.getTime() - 7 * 86_400_000;
  const failures = view.syncLogs.filter((l) => (l.status === 'failed' || l.status === 'partial') && Date.parse(l.startedAt) >= weekAgo);
  const used = view.apiRequestsToday ?? 0;
  const usedShare = Math.min(1, used / view.dailyLimit);
  const maxUsage = Math.max(view.dailyLimit, ...usage.map((u) => u.requests));

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Admin overview</h1>
        <p className="text-sm text-muted-foreground">Data pipeline health, API budget and prediction coverage.</p>
      </div>

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">API requests today</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{view.apiRequestsToday === null ? '—' : used} <span className="text-sm font-normal text-muted-foreground">/ {view.dailyLimit}</span></p>
          <div role="meter" aria-label="Daily API budget used" aria-valuemin={0} aria-valuemax={view.dailyLimit} aria-valuenow={used} className="mt-2 h-1.5 rounded-full bg-muted">
            <div className={usedShare > 0.85 ? 'h-1.5 rounded-full bg-warning' : 'h-1.5 rounded-full bg-primary'} style={{ width: `${usedShare * 100}%` }} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Resets 00:00 UTC · low-priority jobs stop at 60%</p>
        </div>
        <StatTile label="Fixtures next 7 days" value={String(view.upcomingFixtures)} />
        <StatTile label="Prediction coverage" value={view.upcomingFixtures ? percent(view.upcomingWithPrediction / view.upcomingFixtures) : '—'} hint={`${view.upcomingWithPrediction} of ${view.upcomingFixtures} upcoming fixtures`} />
        <StatTile label="Failed / partial runs (7 d)" value={String(failures.length)} hint={failures.length ? 'See below' : 'All recent runs succeeded'} />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Run a job</CardTitle>
          <CardDescription>
            Jobs also run automatically from GitHub Actions. Every job is idempotent and locked, so running one again (or while a schedule fires) is safe.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          {(Object.keys(JOB_INFO) as (keyof typeof JOB_INFO)[]).map((job) => (
            <JobButton key={job} job={job} label={JOB_INFO[job].label} description={`${JOB_INFO[job].description}. Last success: ${relativeTime(view.lastSuccessByJob[job] ?? null, now)}`} />
          ))}
        </CardContent>
      </Card>

      {locks.length > 0 ? (
        <Card>
          <CardHeader><CardTitle>Running now</CardTitle></CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {locks.map((l) => (
                <li key={l.job}><span className="font-medium">{l.job}</span> <span className="text-muted-foreground">held by {l.holder} until <LocalTime iso={l.until} /></span></li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Synchronisation failures (last 7 days)</CardTitle>
        </CardHeader>
        <CardContent>
          {failures.length === 0 ? (
            <EmptyState title="No failed or partial runs" />
          ) : (
            <ul className="divide-y divide-border/60">
              {failures.map((l) => (
                <li key={l.id} className="py-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <Badge variant={STATUS_VARIANT[l.status]}>{l.status}</Badge>
                    <span className="font-medium">{l.jobName}</span>
                    <span className="text-xs text-muted-foreground"><LocalTime iso={l.startedAt} withDate /> · {l.triggeredBy} · {l.recordsFailed} failed record(s)</span>
                  </p>
                  {l.errorMessage ? <p className="mt-1 break-words font-mono text-xs text-red-200">{l.errorMessage}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader><CardTitle>Recent runs</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col">Started</TableHead>
                  <TableHead scope="col">Job</TableHead>
                  <TableHead scope="col">Status</TableHead>
                  <TableHead scope="col" className="text-right">Req.</TableHead>
                  <TableHead scope="col" className="hidden text-right sm:table-cell">Ins / upd / fail</TableHead>
                  <TableHead scope="col" className="hidden text-right md:table-cell">Duration</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.syncLogs.slice(0, 15).map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground"><LocalTime iso={l.startedAt} withDate /></TableCell>
                    <TableCell>{l.jobName}<span className="block text-xs text-muted-foreground">{l.triggeredBy}</span></TableCell>
                    <TableCell><Badge variant={STATUS_VARIANT[l.status]}>{l.status}</Badge></TableCell>
                    <TableCell className="text-right">{l.requestCount}</TableCell>
                    <TableCell className="hidden text-right sm:table-cell">{l.recordsInserted} / {l.recordsUpdated} / {l.recordsFailed}</TableCell>
                    <TableCell className="hidden text-right md:table-cell">{l.durationMs === null ? '—' : `${(l.durationMs / 1000).toFixed(1)} s`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>API requests per day</CardTitle>
              <CardDescription>API-Football, last 14 days (UTC). Limit {view.dailyLimit}/day.</CardDescription>
            </CardHeader>
            <CardContent>
              {usage.length === 0 ? (
                <p className="text-sm text-muted-foreground">{repo ? 'No requests recorded yet.' : 'Available with Supabase.'}</p>
              ) : (
                <ul className="space-y-1.5" aria-label="API requests per day">
                  {usage.map((u) => (
                    <li key={u.day} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-2 text-xs tabular-nums">
                      <span className="text-muted-foreground">{u.day}</span>
                      <span className="h-2 rounded-full bg-muted" aria-hidden>
                        <span className="block h-2 rounded-full bg-primary/80" style={{ width: `${(u.requests / maxUsage) * 100}%` }} />
                      </span>
                      <span className="text-right">{u.requests}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Upcoming without prediction</CardTitle>
              <CardDescription>Usually not enough history yet (e.g. promoted teams), or the next run has not happened.</CardDescription>
            </CardHeader>
            <CardContent>
              {view.missingPredictions.length === 0 ? (
                <p className="text-sm text-muted-foreground">Every upcoming fixture has a prediction.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {view.missingPredictions.map((f) => (
                    <li key={f.id} className="flex justify-between gap-2">
                      <Link href={`/matches/${f.id}`} className="truncate hover:text-primary">{f.home.name} vs {f.away.name}</Link>
                      <span className="whitespace-nowrap text-xs text-muted-foreground"><LocalTime iso={f.kickoffAt} withDate /></span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
