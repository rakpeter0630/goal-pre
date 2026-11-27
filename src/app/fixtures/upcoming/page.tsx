import type { Metadata } from 'next';
import { getFixturesInRange, listLeagues } from '@/application/views/queries';
import { FixtureCard } from '@/components/football/fixture-card';
import { LeagueFilter } from '@/components/football/league-filter';
import { EmptyState } from '@/components/football/primitives';
import { PageHeader } from '@/components/layout/site-chrome';
import { formatLongDateUtc, isoDay } from '@/lib/format';
import { param, withQuery, type SearchParams } from '@/lib/search-params';
import { getNow, getTables } from '@/server/data';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Upcoming fixtures' };

const DAYS = 7;

export default async function UpcomingPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const league = param(params, 'league');
  const now = getNow();
  const t = await getTables();
  const [leagues, fixtures] = await Promise.all([
    listLeagues(t),
    getFixturesInRange(t, { from: now, to: new Date(now.getTime() + DAYS * 86_400_000), ...(league ? { leagueSlug: league } : {}), now }),
  ]);
  const upcoming = fixtures.filter((f) => f.status === 'scheduled' || f.status === 'postponed');
  const byDay = new Map<string, typeof upcoming>();
  for (const f of upcoming) byDay.set(isoDay(new Date(f.kickoffAt)), [...(byDay.get(isoDay(new Date(f.kickoffAt))) ?? []), f]);

  return (
    <>
      <PageHeader title="Upcoming fixtures" description={`The next ${DAYS} days, grouped by UTC date. ${upcoming.filter((f) => f.prediction).length} of ${upcoming.length} have a published prediction.`} />
      <div className="space-y-8">
        <LeagueFilter leagues={leagues} active={league} hrefFor={(slug) => withQuery('/fixtures/upcoming', { league: slug })} />
        {byDay.size === 0 ? <EmptyState title="No upcoming fixtures in the next week" /> : null}
        {[...byDay.entries()].map(([day, list]) => (
          <section key={day} aria-labelledby={`day-${day}`} className="space-y-3">
            <h2 id={`day-${day}`} className="sticky top-16 z-10 -mx-1 bg-background/90 px-1 py-2 text-sm font-semibold backdrop-blur">
              {formatLongDateUtc(`${day}T00:00:00Z`)} <span className="font-normal text-muted-foreground">· {list.length} matches</span>
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {list.map((f) => (
                <FixtureCard key={f.id} fixture={f} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
