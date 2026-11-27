import type { Metadata } from 'next';
import Link from 'next/link';
import { JobButton, PublishToggle } from '@/components/admin/action-forms';
import { JOB_INFO } from '@/components/admin/jobs';
import { LocalTime } from '@/components/football/local-time';
import { EmptyState } from '@/components/football/primitives';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { relativeTime } from '@/lib/format';
import { param, withQuery, type SearchParams } from '@/lib/search-params';
import { cn } from '@/lib/utils';
import { getAdminRepository } from '@/server/admin-data';
import { getNow } from '@/server/data';

export const metadata: Metadata = { title: 'Fixtures' };
export const maxDuration = 60;

const RANGES = { past: { label: 'Last 7 days', from: -7, to: 0 }, next: { label: 'Next 7 days', from: 0, to: 7 }, around: { label: '±3 days', from: -3, to: 3 } } as const;
const STATUSES = ['scheduled', 'live', 'finished', 'postponed', 'cancelled'] as const;

export default async function AdminFixturesPage({ searchParams }: { searchParams: SearchParams }) {
  const repo = await getAdminRepository();
  if (!repo) return <EmptyState title="Fixture management requires Supabase" />;
  const params = await searchParams;
  const rangeKey = (param(params, 'range') ?? 'around') as keyof typeof RANGES;
  const range = RANGES[rangeKey] ?? RANGES.around;
  const statusParam = param(params, 'status');
  const status = STATUSES.find((s) => s === statusParam);
  const leagueId = param(params, 'league');
  const now = getNow();

  const [leagues, fixtures] = await Promise.all([
    repo.leaguesWithSeasons(),
    repo.fixtures({
      leagueId: leagueId && /^[0-9a-f-]{36}$/i.test(leagueId) ? leagueId : undefined,
      status,
      from: new Date(now.getTime() + range.from * 86_400_000).toISOString(),
      to: new Date(now.getTime() + range.to * 86_400_000).toISOString(),
      limit: 300,
    }),
  ]);
  const href = (q: Record<string, string | undefined>) => withQuery('/admin/fixtures', { range: rangeKey, status, league: leagueId, ...q });
  const chip = (active: boolean) => cn('rounded-full border px-3 py-1 text-xs', active ? 'border-primary/50 bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:text-foreground');

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Fixtures</h1>
        <p className="text-sm text-muted-foreground">Fixtures are keyed by provider id, so re-syncing updates rows instead of duplicating them.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <JobButton job="sync-fixtures" label={JOB_INFO['sync-fixtures'].label} description={JOB_INFO['sync-fixtures'].description} />
        <JobButton job="sync-match-details" label={JOB_INFO['sync-match-details'].label} description={JOB_INFO['sync-match-details'].description} />
      </div>

      <div className="space-y-2">
        <nav aria-label="Date range" className="flex flex-wrap gap-1.5">
          {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((k) => (
            <Link key={k} href={href({ range: k })} aria-current={k === rangeKey ? 'page' : undefined} className={chip(k === rangeKey)}>{RANGES[k].label}</Link>
          ))}
        </nav>
        <nav aria-label="Status" className="flex flex-wrap gap-1.5">
          <Link href={href({ status: undefined })} aria-current={!status ? 'page' : undefined} className={chip(!status)}>Any status</Link>
          {STATUSES.map((s) => (
            <Link key={s} href={href({ status: s })} aria-current={s === status ? 'page' : undefined} className={chip(s === status)}>{s}</Link>
          ))}
        </nav>
        <nav aria-label="League" className="flex flex-wrap gap-1.5">
          <Link href={href({ league: undefined })} aria-current={!leagueId ? 'page' : undefined} className={chip(!leagueId)}>All leagues</Link>
          {leagues.filter((l) => l.is_active).map((l) => (
            <Link key={l.id} href={href({ league: l.id })} aria-current={l.id === leagueId ? 'page' : undefined} className={chip(l.id === leagueId)}>{l.short_name ?? l.name}</Link>
          ))}
        </nav>
      </div>

      {fixtures.length === 0 ? (
        <EmptyState title="No fixtures for these filters">Run “Sync fixtures &amp; results” to load them from the provider.</EmptyState>
      ) : (
        <Card>
          <CardContent className="p-0 sm:p-2">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col">Kick-off</TableHead>
                  <TableHead scope="col">Match</TableHead>
                  <TableHead scope="col">Status</TableHead>
                  <TableHead scope="col">Prediction</TableHead>
                  <TableHead scope="col" className="hidden lg:table-cell">Synced</TableHead>
                  <TableHead scope="col" className="text-right">Public</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fixtures.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground"><LocalTime iso={f.kickoffAt} withDate /></TableCell>
                    <TableCell>
                      <Link href={`/matches/${f.id}`} className="hover:text-primary">{f.home} vs {f.away}</Link>
                      {f.result ? <span className="ml-2 font-semibold tabular-nums">{f.result}</span> : null}
                      <span className="block text-xs text-muted-foreground">{f.leagueName}</span>
                    </TableCell>
                    <TableCell><Badge variant={f.status === 'live' ? 'live' : f.status === 'scheduled' ? 'info' : 'neutral'}>{f.status}</Badge></TableCell>
                    <TableCell className="text-xs">
                      {f.prediction ? (
                        <span>{f.prediction.status} · <span className="text-muted-foreground">{relativeTime(f.prediction.generatedAt, now)}</span></span>
                      ) : (
                        <span className="text-muted-foreground">none</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                      {relativeTime(f.lastSyncedAt, now)}
                      {f.status === 'finished' ? <span className="block">stats {f.detailsSyncedAt ? relativeTime(f.detailsSyncedAt, now) : 'pending'}</span> : null}
                    </TableCell>
                    <TableCell className="text-right">
                      <span className="sr-only">{f.isPublished ? 'Published' : 'Hidden'}</span>
                      <PublishToggle id={f.id} isPublished={f.isPublished} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </>
  );
}
