/**
 * Walk-forward backtest from CSV files (football-data.co.uk layout).
 *
 *   npm run backtest -- data/E0_2324.csv data/E0_2425.csv --from 2024-08-01 [--to 2025-06-30] [--json report.json]
 *
 * Earlier files only serve as history; only matches in [from, to) are scored.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { runBacktest } from '@/domain/predictions/evaluation/backtest';
import { parseResultsCsv } from '@/infrastructure/backtest/csv-history';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { from: { type: 'string' }, to: { type: 'string' }, json: { type: 'string' } },
});

if (positionals.length === 0 || !values.from) {
  console.error('usage: npm run backtest -- <file.csv>... --from YYYY-MM-DD [--to YYYY-MM-DD] [--json out.json]');
  process.exit(1);
}

const matches = positionals.flatMap((file) => {
  const { matches: rows, skippedRows } = parseResultsCsv(readFileSync(file, 'utf8'), basename(file));
  if (skippedRows > 0) console.warn(`${file}: skipped ${skippedRows} row(s) without a usable result`);
  return rows;
});
const to = values.to ?? new Date(Math.max(...matches.map((m) => Date.parse(m.kickoffAt))) + 86_400_000).toISOString();

const report = runBacktest(matches, { from: values.from, to });

const fmt = (v: number | undefined, digits = 4) => (v === undefined ? '—' : v.toFixed(digits));
console.log(`\n${report.modelName} ${report.modelVersion}`);
console.log(`Period ${report.from.slice(0, 10)} → ${report.to.slice(0, 10)} · history rows ${matches.length}`);
console.log(`Candidates ${report.candidates} · evaluated ${report.evaluated} · skipped ${report.skipped} ${JSON.stringify(report.skippedByReason)}\n`);
console.log('Metric               Model     Base rate');
console.log(`Brier (1X2, 0..2)    ${fmt(report.metrics?.brier)}    ${fmt(report.baseline?.brier)}`);
console.log(`Log loss             ${fmt(report.metrics?.logLoss)}    ${fmt(report.baseline?.logLoss)}`);
console.log(`RPS                  ${fmt(report.metrics?.rps)}    ${fmt(report.baseline?.rps)}`);
console.log(`1X2 accuracy         ${fmt(report.metrics?.outcomeAccuracy, 3)}     ${fmt(report.baseline?.outcomeAccuracy, 3)}`);
console.log(`Exact-score accuracy ${fmt(report.metrics?.exactScoreAccuracy, 3)}`);
console.log(`Exact-score log loss ${fmt(report.metrics?.exactScoreLogLoss)}`);
console.log(`Goals MAE (per side) ${fmt(report.metrics?.goalsMeanAbsoluteError)}`);
console.log('\nCalibration (predicted → observed):');
for (const b of report.calibration) {
  if (b.count === 0) continue;
  console.log(`  ${(b.lower * 100).toFixed(0).padStart(3)}–${(b.upper * 100).toFixed(0).padEnd(3)}%  n=${String(b.count).padStart(4)}  ${fmt(b.meanPredicted ?? undefined, 3)} → ${fmt(b.observedFrequency ?? undefined, 3)}`);
}

if (values.json) {
  writeFileSync(values.json, JSON.stringify(report, null, 2));
  console.log(`\nFull report written to ${values.json}`);
}
