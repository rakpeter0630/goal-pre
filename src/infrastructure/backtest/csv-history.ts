/**
 * Loads historical results from CSV files in the football-data.co.uk layout
 * (columns Date, Time?, HomeTeam, AwayTeam, FTHG, FTAG), for offline backtests.
 *
 * Rows without a full-time score are skipped and counted; nothing is filled in.
 * Kick-off times in these files are UK local time; they are read as UTC, which
 * is accurate to the day and good enough for day-level walk-forward grouping.
 */
import type { HistoricalMatch } from '@/domain/predictions/engine/types';

export interface CsvLoadResult {
  readonly matches: HistoricalMatch[];
  readonly skippedRows: number;
}

/** Minimal RFC 4180 line splitter (quoted fields, escaped quotes). */
export function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/** `dd/mm/yyyy` or `dd/mm/yy` (+ optional `HH:MM`) → ISO timestamp, or null. */
export function parseUkDate(date: string, time: string | undefined): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(date.trim());
  if (!match) return null;
  const [, d, m, y] = match;
  const year = y!.length === 2 ? 2000 + Number(y) : Number(y);
  const hm = time && /^\d{1,2}:\d{2}$/.test(time.trim()) ? time.trim().split(':') : ['12', '00'];
  const iso = Date.UTC(year, Number(m) - 1, Number(d), Number(hm[0]), Number(hm[1]));
  const check = new Date(iso);
  if (check.getUTCDate() !== Number(d) || check.getUTCMonth() !== Number(m) - 1) return null;
  return check.toISOString();
}

export function parseResultsCsv(text: string, source = 'csv'): CsvLoadResult {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = splitCsvLine(lines[0] ?? '').map((h) => h.trim());
  const col = (name: string) => header.indexOf(name);
  const idx = { date: col('Date'), time: col('Time'), home: col('HomeTeam'), away: col('AwayTeam'), hg: col('FTHG'), ag: col('FTAG') };
  if ([idx.date, idx.home, idx.away, idx.hg, idx.ag].some((i) => i < 0)) {
    throw new Error(`${source}: missing required columns (Date, HomeTeam, AwayTeam, FTHG, FTAG)`);
  }

  const matches: HistoricalMatch[] = [];
  let skippedRows = 0;
  lines.slice(1).forEach((line, row) => {
    const f = splitCsvLine(line);
    const kickoffAt = parseUkDate(f[idx.date] ?? '', idx.time >= 0 ? f[idx.time] : undefined);
    const home = f[idx.home]?.trim();
    const away = f[idx.away]?.trim();
    const hg = Number(f[idx.hg]);
    const ag = Number(f[idx.ag]);
    if (!kickoffAt || !home || !away || f[idx.hg]?.trim() === '' || !Number.isInteger(hg) || !Number.isInteger(ag)) {
      skippedRows++;
      return;
    }
    matches.push({
      fixtureId: `${source}:${row + 2}`,
      kickoffAt,
      homeTeamId: home,
      awayTeamId: away,
      homeGoals: hg,
      awayGoals: ag,
      homeXg: null,
      awayXg: null,
    });
  });
  return { matches, skippedRows };
}
