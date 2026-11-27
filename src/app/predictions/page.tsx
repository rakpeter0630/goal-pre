import { CheckCircle2, ChevronLeft, ChevronRight, XCircle } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getPredictionHistory, listLeagues } from '@/application/views/queries';
import { LeagueFilter } from '@/components/football/league-filter';
import { EmptyState } from '@/components/football/primitives';
import { PageHeader } from '@/components/layout/site-chrome';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decimal, formatDateUtc, percent } from '@/lib/format';
import { param, withQuery, type SearchParams } from '@/lib/search-params';
import { cn } from '@/lib/utils';
import { getTables } from '@/server/data';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Prediction history' };

const PAGE_SIZE = 25;
const OUTCOME_FILTERS = [
  { value: undefined, label: 'All' },
  { value: 'correct', label: '1X2 correct' },
  { value: 'incorrect', label: '1X2 incorrect' },
] as const;

export default async function HistoryPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const league = param(params, 'league');
  const outcomeParam = param(params, 'outcome');
  const outcome = outcomeParam === 'correct' || outcomeParam === 'incorrect' ? outcomeParam : undefined;
  const page = Math.max(1, Number(param(params, 'page') ?? '1') || 1);
  const t = await getTables();
  const [leagues, history] = await Promise.all([
    listLeagues(t),
    getPredictionHistory(t, { page, pageSize: PAGE_SIZE, ...(league ? { leagueSlug: league } : {}), ...(outcome ? { outcome } : {}) }),
  ]);
  const pages = Math.max(1, Math.ceil(history.total / PAGE_SIZE));
  const href = (q: { league?: string | undefined; outcome?: string | undefined; page?: number | undefined }) =>
    withQuery('/predictions', { league: q.league, outcome: q.outcome, page: q.page && q.page > 1 ? q.page : undefined });

  return (
    <>
      <PageHeader title="Prediction history" description={`${history.total} evaluated predictions. Each was published before kick-off and can never be edited afterwards.`} />
      <div className="space-y-4">
        <LeagueFilter leagues={leagues} active={league} hrefFor={(slug) => href({ league: slug, outcome })} />
        <nav aria-label="Filter by result" className="flex gap-1.5">
          {OUTCOME_FILTERS.map((f) => (
            <Link
              key={f.label}
              href={href({ league, outcome: f.value })}
              aria-current={outcome === f.value ? 'page' : undefined}
              className={cn('rounded-full border px-3 py-1 text-xs', outcome === f.value ? 'border-primary/50 bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:text-foreground')}
            >
              {f.label}
            </Link>
          ))}
        </nav>

        {history.rows.length === 0 ? (
          <EmptyState title="No evaluated predictions match these filters" />
        ) : (
          <Card>
            <CardContent className="p-0 sm:p-2">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead scope="col">Date</TableHead>
                    <TableHead scope="col">Match</TableHead>
                    <TableHead scope="col" className="hidden text-right md:table-cell">H / D / A</TableHead>
                    <TableHead scope="col" className="text-center">Predicted</TableHead>
                    <TableHead scope="col" className="text-center">Result</TableHead>
                    <TableHead scope="col" className="text-center">1X2</TableHead>
                    <TableHead scope="col" className="hidden text-right sm:table-cell">Brier</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.rows.map((r) => (
                    <TableRow key={r.predictionId}>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateUtc(r.kickoffAt)}</TableCell>
                      <TableCell>
                        <Link href={`/matches/${r.fixtureId}`} className="hover:text-primary">
                          {r.home.name} <span className="text-muted-foreground">vs</span> {r.away.name}
                        </Link>
                        <p className="text-xs text-muted-foreground">{r.league.name}</p>
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-right text-muted-foreground md:table-cell">
                        {percent(r.probHome)} / {percent(r.probDraw)} / {percent(r.probAway)}
                      </TableCell>
                      <TableCell className="text-center">
                        {r.predictedScore.home}–{r.predictedScore.away}
                        {r.exactScoreCorrect ? <span className="ml-1 text-xs text-primary">exact</span> : null}
                      </TableCell>
                      <TableCell className="text-center font-semibold">{r.actualScore.home}–{r.actualScore.away}</TableCell>
                      <TableCell className="text-center">
                        {r.outcomeCorrect ? (
                          <span className="inline-flex items-center gap-1 text-green-300"><CheckCircle2 className="size-4" aria-hidden />Correct</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-red-300"><XCircle className="size-4" aria-hidden />Missed</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-right sm:table-cell">{decimal(r.brier, 3)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {pages > 1 ? (
          <nav aria-label="Pagination" className="flex items-center justify-between text-sm">
            <Button asChild variant="secondary" size="sm" className={page <= 1 ? 'pointer-events-none opacity-50' : ''}>
              <Link href={href({ league, outcome, page: page - 1 })} aria-disabled={page <= 1}><ChevronLeft aria-hidden /> Newer</Link>
            </Button>
            <span className="text-muted-foreground">Page {page} of {pages}</span>
            <Button asChild variant="secondary" size="sm" className={page >= pages ? 'pointer-events-none opacity-50' : ''}>
              <Link href={href({ league, outcome, page: page + 1 })} aria-disabled={page >= pages}>Older <ChevronRight aria-hidden /></Link>
            </Button>
          </nav>
        ) : null}
      </div>
    </>
  );
}
