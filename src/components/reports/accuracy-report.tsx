import type { AccuracyView } from '@/application/views/types';
import { CalibrationChart, TrendChart } from '@/components/charts/accuracy-charts';
import { EmptyState, StatTile } from '@/components/football/primitives';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decimal, percent } from '@/lib/format';

/** Shared by the public accuracy page and the admin performance report. */
export function AccuracyReport({ view }: { view: AccuracyView }) {
  const { totals } = view;
  if (totals.evaluated === 0) {
    return <EmptyState title="No evaluated predictions yet">Predictions are scored automatically once matches finish.</EmptyState>;
  }
  return (
    <div className="space-y-6">
      {view.truncated ? <Alert tone="info">Showing the most recent {totals.evaluated} evaluated predictions.</Alert> : null}
      <section aria-label="Overall accuracy" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label="Evaluated" value={String(totals.evaluated)} />
        <StatTile label="1X2 accuracy" value={percent(totals.outcomeAccuracy, 1)} hint="Random guessing: 33.3%" />
        <StatTile label="Exact score" value={percent(totals.exactScoreAccuracy, 1)} hint="Most likely score hit" />
        <StatTile label="Brier score" value={decimal(totals.brier, 3)} hint="0 perfect · 0.667 uniform guess" />
        <StatTile label="Log loss" value={decimal(totals.logLoss, 3)} hint="Lower is better · 1.099 uniform" />
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>1X2 accuracy by week</CardTitle>
            <CardDescription>Share of matches where the most probable outcome happened.</CardDescription>
          </CardHeader>
          <CardContent><TrendChart data={view.trend} metric="outcomeAccuracy" /></CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Brier score by week</CardTitle>
            <CardDescription>Probability error across home/draw/away. Lower is better.</CardDescription>
          </CardHeader>
          <CardContent><TrendChart data={view.trend} metric="brier" /></CardContent>
        </Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Calibration</CardTitle>
            <CardDescription>Do 60% predictions happen about 60% of the time?</CardDescription>
          </CardHeader>
          <CardContent><CalibrationChart buckets={view.calibration} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>By league</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col">League</TableHead>
                  <TableHead scope="col" className="text-right">Matches</TableHead>
                  <TableHead scope="col" className="text-right">1X2</TableHead>
                  <TableHead scope="col" className="text-right">Exact</TableHead>
                  <TableHead scope="col" className="text-right">Brier</TableHead>
                  <TableHead scope="col" className="hidden text-right sm:table-cell">Log loss</TableHead>
                  <TableHead scope="col" className="hidden text-right sm:table-cell">RPS</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.byLeague.map((row) => (
                  <TableRow key={row.league.id}>
                    <TableCell>{row.league.name}</TableCell>
                    <TableCell className="text-right">{row.evaluated}</TableCell>
                    <TableCell className="text-right">{percent(row.outcomeAccuracy, 1)}</TableCell>
                    <TableCell className="text-right">{percent(row.exactScoreAccuracy, 1)}</TableCell>
                    <TableCell className="text-right">{decimal(row.brier, 3)}</TableCell>
                    <TableCell className="hidden text-right sm:table-cell">{decimal(row.logLoss, 3)}</TableCell>
                    <TableCell className="hidden text-right sm:table-cell">{decimal(row.rps, 3)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
