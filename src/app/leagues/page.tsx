import type { Metadata } from 'next';
import Link from 'next/link';
import { listLeagues } from '@/application/views/queries';
import { EmptyState, TeamCrest } from '@/components/football/primitives';
import { PageHeader } from '@/components/layout/site-chrome';
import { Card } from '@/components/ui/card';
import { getTables } from '@/server/data';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Leagues' };

export default async function LeaguesPage() {
  const leagues = await listLeagues(await getTables());
  return (
    <>
      <PageHeader title="Leagues" description="Competitions with synced fixtures and model predictions." />
      {leagues.length === 0 ? <EmptyState title="No leagues are active yet" /> : null}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {leagues.map((l) => (
          <li key={l.id}>
            <Card className="relative flex items-center gap-4 p-5 transition-colors hover:border-primary/40">
              <TeamCrest team={{ name: l.name, logoUrl: l.logoUrl }} size="lg" />
              <div>
                <h2 className="font-semibold">
                  <Link href={`/leagues/${l.slug}`} className="after:absolute after:inset-0">
                    {l.name}
                  </Link>
                </h2>
                <p className="text-sm text-muted-foreground">{l.countryName ?? 'International'}</p>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
