import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTeamPage } from '@/application/views/queries';
import type { TeamRecordSummary } from '@/application/views/types';
import { FormTable } from '@/components/football/analysis-panels';
import { FixtureCard } from '@/components/football/fixture-card';
import { EmptyState, StatTile, TeamCrest } from '@/components/football/primitives';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decimal, percent } from '@/lib/format';
import { getNow, getTables } from '@/server/data';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const view = await getTeamPage(await getTables(), (await params).slug, getNow());
  return { title: view?.team.name ?? 'Team' };
}

function SplitRow({ label, s }: { label: string; s: TeamRecordSummary }) {
  return (
    <TableRow>
      <TableHead scope="row" className="normal-case tracking-normal text-foreground">{label}</TableHead>
      <TableCell className="text-right">{s.played}</TableCell>
      <TableCell className="text-right">{s.won}-{s.drawn}-{s.lost}</TableCell>
      <TableCell className="text-right">{decimal(s.pointsPerGame)}</TableCell>
      <TableCell className="text-right">{decimal(s.goalsForPerGame)}</TableCell>
      <TableCell className="text-right">{decimal(s.goalsAgainstPerGame)}</TableCell>
      <TableCell className="text-right">{s.xgMatches ? `${decimal(s.xgForPerGame)}–${decimal(s.xgAgainstPerGame)}` : '—'}</TableCell>
    </TableRow>
  );
}

export default async function TeamPage({ params }: Props) {
  const view = await getTeamPage(await getTables(), (await params).slug, getNow());
  if (!view) notFound();
  const { team, leagues, recent, upcoming, overall, home, away } = view;

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <TeamCrest team={team} size="lg" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{team.name}</h1>
          <p className="text-sm text-muted-foreground">
            {[team.venueName, team.venueCity].filter(Boolean).join(', ') || 'Venue unknown'}
            {leagues.length ? ' · ' : ''}
            {leagues.map((l, i) => (
              <span key={l.id}>
                {i > 0 ? ', ' : ''}
                <Link href={`/leagues/${l.slug}`} className="hover:text-primary">{l.name}</Link>
              </span>
            ))}
          </p>
        </div>
      </header>

      <section aria-label="Season summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Record (W-D-L)" value={`${overall.won}-${overall.drawn}-${overall.lost}`} hint={`Last ${overall.played} finished matches`} />
        <StatTile label="Points per game" value={decimal(overall.pointsPerGame)} />
        <StatTile label="Goals for / against" value={`${decimal(overall.goalsForPerGame)} / ${decimal(overall.goalsAgainstPerGame)}`} hint="Per game" />
        <StatTile label="xG for / against" value={overall.xgMatches ? `${decimal(overall.xgForPerGame)} / ${decimal(overall.xgAgainstPerGame)}` : '—'} hint={`${overall.xgMatches} of ${overall.played} matches have xG`} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Recent matches</CardTitle>
              <CardDescription>Most recent first.</CardDescription>
            </CardHeader>
            <CardContent>
              <FormTable team={team} entries={recent} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Home and away</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead scope="col"><span className="sr-only">Split</span></TableHead>
                    <TableHead scope="col" className="text-right">P</TableHead>
                    <TableHead scope="col" className="text-right">W-D-L</TableHead>
                    <TableHead scope="col" className="text-right">PPG</TableHead>
                    <TableHead scope="col" className="text-right">GF/g</TableHead>
                    <TableHead scope="col" className="text-right">GA/g</TableHead>
                    <TableHead scope="col" className="text-right">xG/g</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <SplitRow label="Home" s={home} />
                  <SplitRow label="Away" s={away} />
                  <SplitRow label="All" s={overall} />
                </TableBody>
              </Table>
              <p className="mt-2 text-xs text-muted-foreground">Clean sheets {percent(overall.cleanSheetRate)} · both teams scored {percent(overall.bttsRate)}</p>
            </CardContent>
          </Card>
        </div>
        <section aria-labelledby="next-heading" className="space-y-3">
          <h2 id="next-heading" className="text-lg font-semibold">Next fixtures</h2>
          {upcoming.length ? upcoming.map((f) => <FixtureCard key={f.id} fixture={f} />) : <EmptyState title="No scheduled fixtures" />}
        </section>
      </div>
    </div>
  );
}
