import type { Metadata } from 'next';
import { getAccuracy, listLeagues } from '@/application/views/queries';
import { LeagueFilter } from '@/components/football/league-filter';
import { PageHeader } from '@/components/layout/site-chrome';
import { AccuracyReport } from '@/components/reports/accuracy-report';
import { param, withQuery, type SearchParams } from '@/lib/search-params';
import { getTables } from '@/server/data';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Prediction accuracy' };

export default async function AccuracyPage({ searchParams }: { searchParams: SearchParams }) {
  const league = param(await searchParams, 'league');
  const t = await getTables();
  const [leagues, view] = await Promise.all([listLeagues(t), getAccuracy(t, league ? { leagueSlug: league } : {})]);
  return (
    <>
      <PageHeader
        title="Prediction accuracy"
        description="Every published prediction is scored against the final (90-minute) result. Nothing is removed afterwards: misses count as much as hits."
      />
      <div className="space-y-6">
        <LeagueFilter leagues={leagues} active={league} hrefFor={(slug) => withQuery('/accuracy', { league: slug })} />
        <AccuracyReport view={view} />
      </div>
    </>
  );
}
