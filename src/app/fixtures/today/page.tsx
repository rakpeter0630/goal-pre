import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getFixturesInRange, listLeagues } from '@/application/views/queries';
import { FixturesByLeague } from '@/components/football/fixture-card';
import { LeagueFilter } from '@/components/football/league-filter';
import { EmptyState } from '@/components/football/primitives';
import { PageHeader } from '@/components/layout/site-chrome';
import { Button } from '@/components/ui/button';
import { formatLongDateUtc, isoDay, utcDayRange } from '@/lib/format';
import { param, withQuery, type SearchParams } from '@/lib/search-params';
import { getNow, getTables } from '@/server/data';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: "Today's fixtures" };

export default async function TodayPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const now = getNow();
  const league = param(params, 'league');
  const requested = param(params, 'date');
  const day = requested && utcDayRange(requested) ? requested : isoDay(now);
  const range = utcDayRange(day);
  if (!range) throw new Error('unreachable');
  const t = await getTables();
  const [leagues, fixtures] = await Promise.all([listLeagues(t), getFixturesInRange(t, { ...range, ...(league ? { leagueSlug: league } : {}), now })]);

  const shift = (days: number) => isoDay(new Date(range.from.getTime() + days * 86_400_000));
  const isToday = day === isoDay(now);

  return (
    <>
      <PageHeader title={isToday ? "Today's fixtures" : 'Fixtures'} description={`${formatLongDateUtc(range.from.toISOString())} · day boundaries in UTC, kick-off times in your local time.`}>
        <nav aria-label="Change day" className="flex gap-2">
          <Button asChild variant="secondary" size="sm">
            <Link href={withQuery('/fixtures/today', { date: shift(-1), league })}>
              <ChevronLeft aria-hidden /> Previous day
            </Link>
          </Button>
          {!isToday ? (
            <Button asChild variant="secondary" size="sm">
              <Link href={withQuery('/fixtures/today', { league })}>Today</Link>
            </Button>
          ) : null}
          <Button asChild variant="secondary" size="sm">
            <Link href={withQuery('/fixtures/today', { date: shift(1), league })}>
              Next day <ChevronRight aria-hidden />
            </Link>
          </Button>
        </nav>
      </PageHeader>
      <div className="space-y-6">
        <LeagueFilter leagues={leagues} active={league} hrefFor={(slug) => withQuery('/fixtures/today', { date: isToday ? undefined : day, league: slug })} />
        {fixtures.length ? <FixturesByLeague fixtures={fixtures} leagues={leagues} /> : <EmptyState title="No fixtures on this day" />}
      </div>
    </>
  );
}
