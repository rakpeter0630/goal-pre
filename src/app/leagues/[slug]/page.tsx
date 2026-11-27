import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLeaguePage } from '@/application/views/queries';
import { FixtureCard } from '@/components/football/fixture-card';
import { EmptyState, FormGuide, StatTile, TeamCrest } from '@/components/football/primitives';
import { PageHeader } from '@/components/layout/site-chrome';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decimal, percent } from '@/lib/format';
import { getNow, getTables } from '@/server/data';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  return { title: slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) };
}

export default async function LeaguePage({ params }: Props) {
  const { slug } = await params;
  const view = await getLeaguePage(await getTables(), slug, getNow());
  if (!view) notFound();
  const { league, season, standings, upcoming, recent, accuracy } = view;

  return (
    <>
      <PageHeader title={league.name} description={`${league.countryName ?? 'International'}${season ? ` · ${season.name}` : ''}`}>
        <div className="flex gap-2">
          <Button asChild variant="secondary" size="sm">
            <Link href={`/fixtures/upcoming?league=${league.slug}`}>All fixtures</Link>
          </Button>
          <Button asChild variant="secondary" size="sm">
            <Link href={`/predictions?league=${league.slug}`}>Prediction history</Link>
          </Button>
        </div>
      </PageHeader>

      <section aria-label="Model accuracy in this league" className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Evaluated predictions" value={String(accuracy.evaluated)} />
        <StatTile label="1X2 accuracy" value={percent(accuracy.outcomeAccuracy, 1)} />
        <StatTile label="Exact score hit rate" value={percent(accuracy.exactScoreAccuracy, 1)} />
        <StatTile label="Brier score" value={decimal(accuracy.brier, 3)} hint="Lower is better" />
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Table</CardTitle>
          </CardHeader>
          <CardContent>
            {standings.length === 0 ? (
              <EmptyState title="No finished matches this season yet" />
            ) : (
              <Table>
                <TableCaption>Computed from synced final results of the current season (regulation time).</TableCaption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead scope="col" className="w-8">#</TableHead>
                    <TableHead scope="col">Team</TableHead>
                    <TableHead scope="col" className="text-right"><abbr title="Played">P</abbr></TableHead>
                    <TableHead scope="col" className="hidden text-right sm:table-cell"><abbr title="Won">W</abbr></TableHead>
                    <TableHead scope="col" className="hidden text-right sm:table-cell"><abbr title="Drawn">D</abbr></TableHead>
                    <TableHead scope="col" className="hidden text-right sm:table-cell"><abbr title="Lost">L</abbr></TableHead>
                    <TableHead scope="col" className="text-right"><abbr title="Goal difference">GD</abbr></TableHead>
                    <TableHead scope="col" className="text-right"><abbr title="Points">Pts</abbr></TableHead>
                    <TableHead scope="col" className="hidden md:table-cell">Form</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {standings.map((row) => (
                    <TableRow key={row.team.id}>
                      <TableCell className="text-muted-foreground">{row.position}</TableCell>
                      <TableCell>
                        <Link href={`/teams/${row.team.slug}`} className="flex items-center gap-2 hover:text-primary">
                          <TeamCrest team={row.team} size="sm" />
                          <span className="truncate">{row.team.name}</span>
                        </Link>
                      </TableCell>
                      <TableCell className="text-right">{row.played}</TableCell>
                      <TableCell className="hidden text-right sm:table-cell">{row.won}</TableCell>
                      <TableCell className="hidden text-right sm:table-cell">{row.drawn}</TableCell>
                      <TableCell className="hidden text-right sm:table-cell">{row.lost}</TableCell>
                      <TableCell className="text-right">{row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference}</TableCell>
                      <TableCell className="text-right font-semibold">{row.points}</TableCell>
                      <TableCell className="hidden md:table-cell">
                        <FormGuide results={row.form} label={`${row.team.name} form`} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <section aria-labelledby="upcoming-heading" className="space-y-3">
            <h2 id="upcoming-heading" className="text-lg font-semibold">Upcoming</h2>
            {upcoming.length ? upcoming.map((f) => <FixtureCard key={f.id} fixture={f} showLeague={false} />) : <EmptyState title="No scheduled fixtures" />}
          </section>
          <section aria-labelledby="recent-heading" className="space-y-3">
            <h2 id="recent-heading" className="text-lg font-semibold">Recent results</h2>
            {recent.length ? recent.slice(0, 5).map((f) => <FixtureCard key={f.id} fixture={f} showLeague={false} />) : <EmptyState title="No results yet" />}
          </section>
        </div>
      </div>
    </>
  );
}
