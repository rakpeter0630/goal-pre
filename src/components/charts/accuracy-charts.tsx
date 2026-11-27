'use client';

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import type { CalibrationBucket } from '@/domain/predictions/evaluation/metrics';

const INK_MUTED = '#9aa7bd';
const GRID = '#24304a';
const SERIES = '#22c55e';
const REFERENCE = '#64748b';

const axisProps = {
  stroke: GRID,
  tick: { fill: INK_MUTED, fontSize: 12 },
  tickLine: false,
  axisLine: { stroke: GRID },
} as const;

function TooltipBox({ lines }: { lines: readonly string[] }) {
  return (
    <div className="rounded-lg border border-border bg-elevated px-3 py-2 text-xs shadow-lg">
      {lines.map((l, i) => (
        <p key={i} className={i === 0 ? 'font-medium text-foreground' : 'text-muted-foreground'}>
          {l}
        </p>
      ))}
    </div>
  );
}

function DataTable({ caption, headers, rows }: { caption: string; headers: readonly string[]; rows: readonly (readonly string[])[] }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Show data table</summary>
      <div className="mt-2 max-h-64 overflow-auto">
        <table className="w-full text-left tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              {headers.map((h) => (
                <th key={h} scope="col" className="py-1 pr-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-border/50">
                {r.map((c, j) => (
                  <td key={j} className="py-1 pr-3">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export interface TrendPoint {
  readonly weekStart: string;
  readonly evaluated: number;
  readonly outcomeAccuracy: number;
  readonly brier: number;
}

/** One measure per chart: accuracy and Brier have different scales and are never shown on two axes. */
export function TrendChart({ data, metric }: { data: readonly TrendPoint[]; metric: 'outcomeAccuracy' | 'brier' }) {
  const isAccuracy = metric === 'outcomeAccuracy';
  const format = (v: number) => (isAccuracy ? `${(v * 100).toFixed(0)}%` : v.toFixed(3));
  const label = isAccuracy ? '1X2 accuracy' : 'Brier score (lower is better)';
  return (
    <figure>
      <div className="h-56 w-full" role="img" aria-label={`${label} by week, ${data.length} weeks. Data table available below.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={[...data]} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
            <CartesianGrid stroke={GRID} strokeDasharray="0" vertical={false} />
            <XAxis dataKey="weekStart" {...axisProps} tickFormatter={(d: string) => d.slice(5)} minTickGap={24} />
            <YAxis {...axisProps} domain={isAccuracy ? [0, 1] : [0, 'auto']} tickFormatter={format} width={48} />
            {isAccuracy ? <ReferenceLine y={1 / 3} stroke={REFERENCE} strokeDasharray="4 4" label={{ value: 'Random (33%)', fill: INK_MUTED, fontSize: 11, position: 'insideBottomRight' }} /> : null}
            {!isAccuracy ? <ReferenceLine y={2 / 3} stroke={REFERENCE} strokeDasharray="4 4" label={{ value: 'Uniform 1/3 guess (0.667)', fill: INK_MUTED, fontSize: 11, position: 'insideTopRight' }} /> : null}
            <Tooltip
              cursor={{ stroke: INK_MUTED, strokeWidth: 1 }}
              content={({ active, payload }) => {
                const p = payload?.[0]?.payload as TrendPoint | undefined;
                return active && p ? <TooltipBox lines={[`Week of ${p.weekStart}`, `${label}: ${format(p[metric])}`, `${p.evaluated} matches`]} /> : null;
              }}
            />
            <Line type="monotone" dataKey={metric} stroke={SERIES} strokeWidth={2} dot={{ r: 4, fill: SERIES, strokeWidth: 0 }} activeDot={{ r: 6, stroke: '#111a2b', strokeWidth: 2 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <DataTable
        caption={`${label} by week`}
        headers={['Week of', label, 'Matches']}
        rows={data.map((d) => [d.weekStart, format(d[metric]), String(d.evaluated)])}
      />
    </figure>
  );
}

/** Reliability diagram: predicted probability vs how often it happened. On the diagonal = well calibrated. */
export function CalibrationChart({ buckets }: { buckets: readonly CalibrationBucket[] }) {
  const points = buckets
    .filter((b) => b.count > 0 && b.meanPredicted !== null && b.observedFrequency !== null)
    .map((b) => ({ predicted: b.meanPredicted as number, observed: b.observedFrequency as number, count: b.count, range: `${(b.lower * 100).toFixed(0)}–${(b.upper * 100).toFixed(0)}%` }));
  return (
    <figure>
      <div className="h-64 w-full" role="img" aria-label="Calibration: predicted probability against observed frequency. Data table available below.">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 8, right: 16, bottom: 8, left: -8 }}>
            <CartesianGrid stroke={GRID} />
            <XAxis type="number" dataKey="predicted" domain={[0, 1]} {...axisProps} tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`} name="Predicted" />
            <YAxis type="number" dataKey="observed" domain={[0, 1]} {...axisProps} tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`} width={48} name="Observed" />
            <ZAxis type="number" dataKey="count" range={[64, 320]} />
            <ReferenceLine
              segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]}
              stroke={REFERENCE}
              strokeDasharray="4 4"
              label={{ value: 'Perfect calibration', fill: INK_MUTED, fontSize: 11, position: 'insideTopLeft' }}
            />
            <Tooltip
              cursor={false}
              content={({ active, payload }) => {
                const p = payload?.[0]?.payload as (typeof points)[number] | undefined;
                return active && p ? <TooltipBox lines={[`Bucket ${p.range}`, `Predicted ${(p.predicted * 100).toFixed(1)}%`, `Observed ${(p.observed * 100).toFixed(1)}%`, `${p.count} outcome probabilities`]} /> : null;
              }}
            />
            <Scatter data={points} fill={SERIES} stroke="#111a2b" strokeWidth={2} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 text-xs text-muted-foreground">
        Each point is a bucket of predicted probabilities (home, draw and away all count). Point size reflects how many predictions fall in the bucket.
      </figcaption>
      <DataTable
        caption="Calibration buckets"
        headers={['Bucket', 'Mean predicted', 'Observed', 'Count']}
        rows={points.map((p) => [p.range, `${(p.predicted * 100).toFixed(1)}%`, `${(p.observed * 100).toFixed(1)}%`, String(p.count)])}
      />
    </figure>
  );
}
