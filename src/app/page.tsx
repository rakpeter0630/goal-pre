import { ArrowRight, TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { getAccuracy, getFixturesInRange, getTopPredictions, listLeagues } from '@/application/views/queries';
import { FixturesByLeague } from '@/components/football/fixture-card';
import { LeagueFilter } from '@/components/football/league-filter';
import { LocalTime } from '@/components/football/local-time';
import { EmptyState, FormGuide, ProbabilityBar, StatTile, TeamCrest } from '@/components/football/primitives';
import { PageHeader } from '@/components/layout/site-chrome';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { decimal, formatLongDateUtc, isoDay, OUTCOME_LABEL, percent, utcDayRange } from '@/lib/format';
import { param, withQuery, type SearchParams } from '@/lib/search-params';
import { getNow, getTables } from '@/server/data';

export const dynamic = 'force-dynamic';

export default async function HomePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const league = param(params, 'league');
  const now = getNow();
  const today = utcDayRange(isoDay(now));
  if (!today) throw new Error('unreachable');
  const t = await getTables();

  const [leagues, todays, top, accuracy] = await Promise.all([
    listLeagues(t),
    getFixturesInRange(t, { ...today, ...(league ? { leagueSlug: league } : {}), now }),
    getTopPredictions(t, { from: now, to: new Date(now.getTime() + 3 * 86_400_000), limit: 6, now }),
    getAccuracy(t),
  ]);
  const predicted = todays.filter((f) => f.prediction).length;

  return (
    <div className="space-y-10">
      {param(params, 'error') === 'forbidden' ? <Alert tone="error" title="Access denied">That area is for administrators only.</Alert> : null}

      <PageHeader title="Match dashboard" description={<>Today, {formatLongDateUtc(now.toISOString())} (UTC). Kick-off times are shown in your local time zone.</>} />

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Matches today" value={String(todays.length)} hint={league ? 'In the selected league' : 'All leagues'} />
        <StatTile label="With prediction" value={String(predicted)} hint={todays.length ? `${percent(predicted / todays.length)} of today's matches` : undefined} />
        <StatTile label="1X2 accuracy" value={percent(accuracy.totals.outcomeAccuracy, 1)} hint={`${accuracy.totals.evaluated} evaluated predictions`} />
        <StatTile label="Brier score" value={decimal(accuracy.totals.brier, 3)} hint="Lower is better · 0.667 = uniform guess" />
      </section>

      <section aria-labelledby="today-heading" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="today-heading" className="text-lg font-semibold">Today&apos;s matches</h2>
          <Button asChild variant="link" size="sm">
            <Link href="/fixtures/upcoming">
              Upcoming fixtures <ArrowRight aria-hidden />
            </Link>
          </Button>
        </div>
        <LeagueFilter leagues={leagues} active={league} hrefFor={(slug) => withQuery('/', { league: slug })} />
        {todays.length > 0 ? (
          <FixturesByLeague fixtures={todays} leagues={leagues} />
        ) : (
          <EmptyState title="No matches today">
            <Link href="/fixtures/upcoming" className="text-primary hover:underline">See upcoming fixtures</Link>
          </EmptyState>
        )}
      </section>

      <section aria-labelledby="top-heading" className="space-y-4">
        <div>
          <h2 id="top-heading" className="flex items-center gap-2 text-lg font-semibold">
            <TrendingUp className="size-5 text-primary" aria-hidden /> Top statistical predictions
          </h2>
          <p className="text-sm text-muted-foreground">Upcoming matches in the next 3 days with the highest single-outcome probability. These are not tips: even 70% favourites lose 3 times in 10.</p>
        </div>
        {top.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {top.map((f) =>
              f.prediction ? (
                <Card key={f.id} className="relative">
                  <CardHeader className="pb-2">
                    <CardDescription className="flex justify-between text-xs">
                      <span>{f.league.name}</span>
                      <LocalTime iso={f.kickoffAt} withDate />
                    </CardDescription>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <TeamCrest team={f.home} size="sm" /> {f.home.name}
                      <span className="text-muted-foreground">vs</span>
                      {f.away.name} <TeamCrest team={f.away} size="sm" />
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex items-end justify-between">
                      <div>
                        <p className="text-xs text-muted-foreground">{OUTCOME_LABEL[f.prediction.favourite.outcome]}</p>
                        <p className="text-3xl font-semibold tabular-nums text-primary">{percent(f.prediction.favourite.probability)}</p>
                      </div>
                      <div className="text-right text-xs text-muted-foreground">
                        <p>Most likely <span className="font-semibold text-foreground">{f.prediction.score.home}–{f.prediction.score.away}</span></p>
                        <p>xG {decimal(f.prediction.expectedGoals.home)}–{decimal(f.prediction.expectedGoals.away)}</p>
                      </div>
                    </div>
                    <ProbabilityBar probabilities={f.prediction.probabilities} size="sm" />
                    <div className="flex justify-between">
                      <FormGuide results={f.form.home} label={`${f.home.name} form`} />
                      <FormGuide results={f.form.away} label={`${f.away.name} form`} />
                    </div>
                  </CardContent>
                  <Link href={`/matches/${f.id}`} className="absolute inset-0 rounded-[var(--radius-card)]" aria-label={`${f.home.name} vs ${f.away.name} — match analysis`} />
                </Card>
              ) : null,
            )}
          </div>
        ) : (
          <EmptyState title="No published predictions for the next 3 days" />
        )}
      </section>
    </div>
  );
}
