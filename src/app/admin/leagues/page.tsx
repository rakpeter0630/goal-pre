import type { Metadata } from 'next';
import { JobButton, LeagueSettingsForm, SetCurrentSeasonButton } from '@/components/admin/action-forms';
import { CreateLeagueForm } from '@/components/admin/create-league-form';
import { JOB_INFO } from '@/components/admin/jobs';
import { EmptyState } from '@/components/football/primitives';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getAdminRepository } from '@/server/admin-data';

export const metadata: Metadata = { title: 'Leagues & seasons' };
export const maxDuration = 60;

export default async function AdminLeaguesPage() {
  const repo = await getAdminRepository();
  if (!repo) return <EmptyState title="Managing leagues requires Supabase">Development fixtures are read-only.</EmptyState>;
  const leagues = await repo.leaguesWithSeasons();

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Leagues &amp; seasons</h1>
        <p className="text-sm text-muted-foreground">Only active leagues are synced and shown publicly. Seasons come from the provider via “Sync leagues &amp; seasons”.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <JobButton job="sync-leagues" label={JOB_INFO['sync-leagues'].label} description={JOB_INFO['sync-leagues'].description} />
        <JobButton job="sync-teams" label={JOB_INFO['sync-teams'].label} description={JOB_INFO['sync-teams'].description} />
      </div>

      {leagues.map((league) => (
        <Card key={league.id}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {league.name}
              <Badge variant={league.is_active ? 'default' : 'neutral'}>{league.is_active ? 'Active' : 'Inactive'}</Badge>
              <span className="text-xs font-normal text-muted-foreground">
                {league.slug} · {league.type.replace('_', ' ')}
                {league.external_id ? ` · ${league.external_provider} ${league.external_id}` : ' · no provider id'}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <LeagueSettingsForm id={league.id} name={league.name} isActive={league.is_active} autoPublish={league.auto_publish_fixtures} displayOrder={league.display_order} />
            {league.seasons.length === 0 ? (
              <p className="text-sm text-muted-foreground">No seasons yet. Activate the league and run “Sync leagues &amp; seasons”.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead scope="col">Season</TableHead>
                    <TableHead scope="col">Dates</TableHead>
                    <TableHead scope="col">Provider id</TableHead>
                    <TableHead scope="col" className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {league.seasons.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-medium">{s.name}</TableCell>
                      <TableCell className="text-muted-foreground">{s.start_date} → {s.end_date}</TableCell>
                      <TableCell className="text-muted-foreground">{s.external_id ?? '—'}</TableCell>
                      <TableCell className="text-right">{s.is_current ? <Badge>Current</Badge> : <SetCurrentSeasonButton leagueId={league.id} seasonId={s.id} />}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle>Add a competition</CardTitle>
          <CardDescription>New leagues start inactive. Find the id in your API-Football dashboard.</CardDescription>
        </CardHeader>
        <CardContent><CreateLeagueForm /></CardContent>
      </Card>
    </>
  );
}
