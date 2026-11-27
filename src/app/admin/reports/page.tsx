import type { Metadata } from 'next';
import { getAccuracy } from '@/application/views/queries';
import { JobButton } from '@/components/admin/action-forms';
import { JOB_INFO } from '@/components/admin/jobs';
import { AccuracyReport } from '@/components/reports/accuracy-report';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decimal, percent } from '@/lib/format';
import { requireAdmin } from '@/server/auth';
import { getTables } from '@/server/data';

export const metadata: Metadata = { title: 'Performance' };
export const maxDuration = 60;

export default async function AdminReportsPage() {
  await requireAdmin('/admin/reports');
  const view = await getAccuracy(await getTables());
  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Prediction performance</h1>
        <p className="text-sm text-muted-foreground">Evaluations are created by “Reconcile predictions” once final results are synced.</p>
      </div>
      <JobButton job="reconcile-predictions" label={JOB_INFO['reconcile-predictions'].label} description={JOB_INFO['reconcile-predictions'].description} />
      <Card>
        <CardHeader>
          <CardTitle>By model version</CardTitle>
          <CardDescription>Changing any engine parameter creates a new version, so versions can be compared directly.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col">Model version</TableHead>
                <TableHead scope="col" className="text-right">Matches</TableHead>
                <TableHead scope="col" className="text-right">1X2</TableHead>
                <TableHead scope="col" className="text-right">Exact</TableHead>
                <TableHead scope="col" className="text-right">Brier</TableHead>
                <TableHead scope="col" className="text-right">Log loss</TableHead>
                <TableHead scope="col" className="hidden text-right sm:table-cell">RPS</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.byModelVersion.map((m) => (
                <TableRow key={m.modelVersion}>
                  <TableCell className="font-mono text-xs">{m.modelVersion}</TableCell>
                  <TableCell className="text-right">{m.evaluated}</TableCell>
                  <TableCell className="text-right">{percent(m.outcomeAccuracy, 1)}</TableCell>
                  <TableCell className="text-right">{percent(m.exactScoreAccuracy, 1)}</TableCell>
                  <TableCell className="text-right">{decimal(m.brier, 3)}</TableCell>
                  <TableCell className="text-right">{decimal(m.logLoss, 3)}</TableCell>
                  <TableCell className="hidden text-right sm:table-cell">{decimal(m.rps, 3)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <AccuracyReport view={view} />
    </>
  );
}
