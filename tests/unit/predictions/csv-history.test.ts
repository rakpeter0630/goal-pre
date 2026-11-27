import { describe, expect, it } from 'vitest';
import { parseResultsCsv, parseUkDate, splitCsvLine } from '@/infrastructure/backtest/csv-history';

describe('csv history loader', () => {
  it('splits quoted fields', () => {
    expect(splitCsvLine('a,"b,c","d ""e"""')).toEqual(['a', 'b,c', 'd "e"']);
  });

  it('parses UK dates with 2- and 4-digit years and rejects impossible dates', () => {
    expect(parseUkDate('16/08/2024', '20:00')).toBe('2024-08-16T20:00:00.000Z');
    expect(parseUkDate('05/01/25', undefined)).toBe('2025-01-05T12:00:00.000Z');
    expect(parseUkDate('31/02/2024', undefined)).toBeNull();
    expect(parseUkDate('2024-08-16', undefined)).toBeNull();
  });

  it('reads results, strips the BOM and skips rows without a score', () => {
    const csv = '﻿Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,FTR\r\nE0,16/08/2024,20:00,Man United,Fulham,1,0,H\r\nE0,17/08/2024,12:30,Ipswich,Liverpool,,,\r\n';
    const { matches, skippedRows } = parseResultsCsv(csv, 'E0');
    expect(skippedRows).toBe(1);
    expect(matches).toEqual([
      { fixtureId: 'E0:2', kickoffAt: '2024-08-16T20:00:00.000Z', homeTeamId: 'Man United', awayTeamId: 'Fulham', homeGoals: 1, awayGoals: 0, homeXg: null, awayXg: null },
    ]);
  });

  it('fails clearly when required columns are missing', () => {
    expect(() => parseResultsCsv('Date,Home,Away\n', 'bad')).toThrow('missing required columns');
  });
});
