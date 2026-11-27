import type { Metadata } from 'next';
import Link from 'next/link';
import { JobButton } from '@/components/admin/action-forms';
import { JOB_INFO } from '@/components/admin/jobs';
import { LocalTime } from '@/components/football/local-time';
import { EmptyState } from '@/components/football/primitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decimal, percent } from '@/lib/format';
import { param, withQuery, type SearchParams } from '@/lib/search-params';
import { cn } from '@/lib/utils';
import { getAdminRepository } from '@/server/admin-data';

export const metadata: Metadata = { title: 'Predictions' };
export const maxDuration = 60;

const PAGE_SIZE = 30;
const STATUSES = ['published', 'superseded', 'draft', 'void'] as const;
const VARIANT = { published: 'default', superseded: 'neutral', draft: 'warning', void: 'live' } as const;

export default async function AdminPredictionsPage({ searchParams }: { searchParams: SearchParams }) {
  const repo = await getAdminRepository();
  if (!repo) return <EmptyState title="Prediction management requires Supabase" />;
  const params = await searchParams;
  const status = STATUSES.find((s) => s === param(params, 'status'));
  const page = Math.max(1, Number(param(params, 'page') ?? '1') || 1);
  const { rows, total } = await repo.predictions({ status, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (q: { status?: string | undefined; page?: number }) => withQuery('/admin/predictions', { status: q.status, page: q.page && q.page > 1 ? q.page : undefined });

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Predictions</h1>
        <p className="text-sm text-muted-foreground">
          Full history, including superseded predictions. Published predictions cannot be edited or deleted: the database rejects it.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <JobButton job="generate-predictions" label={JOB_INFO['generate-predictions'].label} description={JOB_INFO['generate-predictions'].description} />
        <JobButton job="reconcile-predictions" label={JOB_INFO['reconcile-predictions'].label} description={JOB_INFO['reconcile-predictions'].description} />
      </div>
      <nav aria-label="Status" className="flex flex-wrap gap-1.5">
        {[undefined, ...STATUSES].map((s) => (
          <Link key={s ?? 'all'} href={href({ status: s })} aria-current={s === status ? 'page' : undefined} className={cn('rounded-full border px-3 py-1 text-xs', s === status ? 'border-primary/50 bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:text-foreground')}>
            {s ?? 'All'}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <EmptyState title="No predictions" />
      ) : (
        <Card>
          <CardContent className="p-0 sm:p-2">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col">Generated</TableHead>
                  <TableHead scope="col">Match</TableHead>
                  <TableHead scope="col">Status</TableHead>
                  <TableHead scope="col" className="hidden text-right md:table-cell">H / D / A</TableHead>
                  <TableHead scope="col" className="text-center">Score</TableHead>
                  <TableHead scope="col" className="hidden lg:table-cell">Model</TableHead>
                  <TableHead scope="col" className="text-right">Evaluation</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground"><LocalTime iso={p.generatedAt} withDate /></TableCell>
                    <TableCell>
                      <Link href={`/matches/${p.fixtureId}`} className="hover:text-primary">{p.match}</Link>
                      {p.kickoffAt ? <span className="block text-xs text-muted-foreground">kick-off <LocalTime iso={p.kickoffAt} withDate /></span> : null}
                    </TableCell>
                    <TableCell><Badge variant={VARIANT[p.status]}>{p.status}</Badge></TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right text-muted-foreground md:table-cell">{percent(p.probabilities.home)} / {percent(p.probabilities.draw)} / {percent(p.probabilities.away)}</TableCell>
                    <TableCell className="text-center tabular-nums">{p.score}</TableCell>
                    <TableCell className="hidden font-mono text-xs text-muted-foreground lg:table-cell">{p.modelVersion}</TableCell>
                    <TableCell className="text-right text-xs">
                      {p.evaluation ? <span className={p.evaluation.outcomeCorrect ? 'text-green-300' : 'text-red-300'}>{p.evaluation.outcomeCorrect ? 'Correct' : 'Missed'} · Brier {decimal(p.evaluation.brier, 3)}</span> : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center justify-between text-sm">
          <Button asChild variant="secondary" size="sm" className={page <= 1 ? 'pointer-events-none opacity-50' : ''}><Link href={href({ status, page: page - 1 })}>Newer</Link></Button>
          <span className="text-muted-foreground">Page {page} of {pages} · {total} predictions</span>
          <Button asChild variant="secondary" size="sm" className={page >= pages ? 'pointer-events-none opacity-50' : ''}><Link href={href({ status, page: page + 1 })}>Older</Link></Button>
        </nav>
      ) : null}
    </>
  );
}
