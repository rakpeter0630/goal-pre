import Link from 'next/link';
import type { AnalysisView } from '@/application/views/analysis';
import type { FormEntry, HeadToHead, TeamRecordSummary, TeamView } from '@/application/views/types';
import { Alert } from '@/components/ui/alert';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { decimal, formatDateUtc, percent } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FormGuide } from './primitives';

/**
 * Exact-score probabilities as a heatmap table (single-hue sequential scale).
 * Every cell also prints its value, so colour is never the only cue.
 */
export function ScoreMatrix({ grid, homeName, awayName }: { grid: readonly (readonly (number | null)[])[]; homeName: string; awayName: string }) {
  const max = Math.max(...grid.flat().map((v) => v ?? 0), 0.0001);
  const size = grid.length;
  return (
    <Table className="min-w-[22rem] border-separate border-spacing-0.5">
      <caption className="mb-2 text-left text-xs text-muted-foreground">
        Rows: {homeName} goals · Columns: {awayName} goals · {size - 1}+ goal scores are listed under “Most likely scores”.
      </caption>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className="w-10 px-1 text-center">
            <span className="sr-only">{homeName} goals by {awayName} goals</span>
          </TableHead>
          {grid[0]?.map((_, a) => (
            <TableHead key={a} scope="col" className="px-1 text-center">
              {a}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {grid.map((row, h) => (
          <TableRow key={h} className="border-0 hover:bg-transparent">
            <TableHead scope="row" className="px-1 text-center">
              {h}
            </TableHead>
            {row.map((p, a) => {
              const intensity = p === null ? 0 : p / max;
              return (
                <TableCell
                  key={a}
                  title={`${h}-${a}: ${p === null ? 'not stored' : percent(p, 1)}`}
                  className={cn('h-10 rounded px-1 text-center text-xs tabular-nums', intensity > 0.55 ? 'font-semibold text-white' : 'text-foreground/80')}
                  style={{ backgroundColor: `rgb(22 163 74 / ${(0.06 + intensity * 0.8).toFixed(3)})` }}
                >
                  <span className="sr-only">
                    {h}-{a}:{' '}
                  </span>
                  {p === null ? '—' : percent(p, 1)}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function TopScores({ scores }: { scores: readonly { home: number; away: number; probability: number }[] }) {
  const max = Math.max(...scores.map((s) => s.probability), 0.0001);
  return (
    <ol className="space-y-2" aria-label="Most likely exact scores">
      {scores.map((s, i) => (
        <li key={`${s.home}-${s.away}`} className="grid grid-cols-[1.5rem_3rem_1fr_3.5rem] items-center gap-2 text-sm">
          <span className="text-xs text-muted-foreground">{i + 1}</span>
          <span className="font-semibold tabular-nums">
            {s.home}–{s.away}
          </span>
          <span className="h-1.5 rounded-full bg-muted" aria-hidden>
            <span className="block h-1.5 rounded-full bg-primary/80" style={{ width: `${(s.probability / max) * 100}%` }} />
          </span>
          <span className="text-right tabular-nums text-muted-foreground">{percent(s.probability, 1)}</span>
        </li>
      ))}
    </ol>
  );
}

const FACTOR_LABEL: Record<string, string> = {
  league_baseline: 'League baseline',
  home_advantage: 'Home advantage',
  attack_strength: 'Attack strength',
  opponent_defence: 'Opponent defence',
  recent_attack_form: 'Recent attacking form',
  opponent_defence_form: 'Opponent defensive form',
};

function FactorTable({ title, factors, expectedGoals }: { title: string; factors: AnalysisView['factors']; expectedGoals: number }) {
  return (
    <Table>
      <TableCaption className="text-left">
        Expected goals {decimal(expectedGoals)} = product of the multipliers above (after any safety clamping).
      </TableCaption>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col">{title}</TableHead>
          <TableHead scope="col" className="text-right">Effect</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {factors.map((f, i) => {
          const isBaseline = f.key === 'league_baseline';
          const change = (f.multiplier - 1) * 100;
          return (
            <TableRow key={i}>
              <TableCell>
                <p className="font-medium">{FACTOR_LABEL[f.key] ?? f.key}</p>
                <p className="text-xs text-muted-foreground">{f.description}</p>
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">
                {isBaseline ? (
                  `${decimal(f.multiplier)} goals`
                ) : (
                  <span className={change > 0.5 ? 'text-green-300' : change < -0.5 ? 'text-red-300' : 'text-muted-foreground'}>
                    {change >= 0 ? '+' : '−'}
                    {Math.abs(change).toFixed(0)}%
                  </span>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function ExplanationPanel({ analysis, homeName, awayName, expectedGoals }: { analysis: AnalysisView; homeName: string; awayName: string; expectedGoals: { home: number; away: number } }) {
  const replaceLabels = (s: string) => s.replaceAll('Home team', homeName).replaceAll('Away team', awayName);
  return (
    <div className="space-y-6">
      <ul className="space-y-2 text-sm leading-relaxed">
        {analysis.summary.map((line, i) => (
          <li key={i} className="flex gap-2">
            <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />
            <span>{replaceLabels(line)}</span>
          </li>
        ))}
      </ul>
      {analysis.warnings.length > 0 ? (
        <Alert tone="warning" title="Data limitations">
          <ul className="list-disc space-y-1 pl-4">
            {analysis.warnings.map((w, i) => (
              <li key={i}>{replaceLabels(w)}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <FactorTable title={`${homeName} expected goals`} factors={analysis.factors.filter((f) => f.side === 'home').map((f) => ({ ...f, description: replaceLabels(f.description) }))} expectedGoals={expectedGoals.home} />
        <FactorTable title={`${awayName} expected goals`} factors={analysis.factors.filter((f) => f.side === 'away').map((f) => ({ ...f, description: replaceLabels(f.description) }))} expectedGoals={expectedGoals.away} />
      </div>
    </div>
  );
}

function CompareRow({ label, home, away, format, higherIsBetter = true }: { label: string; home: number | null; away: number | null; format: (v: number | null) => string; higherIsBetter?: boolean }) {
  const better = home === null || away === null || home === away ? null : (home > away) === higherIsBetter ? 'home' : 'away';
  return (
    <TableRow>
      <TableCell className={cn('text-right tabular-nums', better === 'home' && 'font-semibold text-foreground')}>{format(home)}</TableCell>
      <TableHead scope="row" className="text-center normal-case tracking-normal">
        {label}
      </TableHead>
      <TableCell className={cn('tabular-nums', better === 'away' && 'font-semibold text-foreground')}>{format(away)}</TableCell>
    </TableRow>
  );
}

export function TeamComparison({ home, away, homeName, awayName, analysis, window }: { home: TeamRecordSummary; away: TeamRecordSummary; homeName: string; awayName: string; analysis: AnalysisView | null; window: number }) {
  const dec = (v: number | null) => decimal(v);
  const pctFmt = (v: number | null) => percent(v);
  const ratio = (v: number | null) => (v === null ? '—' : `${v >= 1 ? '+' : '−'}${Math.abs((v - 1) * 100).toFixed(0)}%`);
  return (
    <Table>
      <TableCaption>
        Last {window} matches before kick-off ({home.played} and {away.played} available). xG averages use only matches with provider xG
        ({home.xgMatches} and {away.xgMatches}). Bold marks the better value.
      </TableCaption>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className="text-right">{homeName}</TableHead>
          <TableHead scope="col" className="text-center">Metric</TableHead>
          <TableHead scope="col">{awayName}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <CompareRow label="Points per game" home={home.pointsPerGame} away={away.pointsPerGame} format={dec} />
        <CompareRow label="Goals scored / game" home={home.goalsForPerGame} away={away.goalsForPerGame} format={dec} />
        <CompareRow label="Goals conceded / game" home={home.goalsAgainstPerGame} away={away.goalsAgainstPerGame} format={dec} higherIsBetter={false} />
        <CompareRow label="xG for / game" home={home.xgForPerGame} away={away.xgForPerGame} format={dec} />
        <CompareRow label="xG against / game" home={home.xgAgainstPerGame} away={away.xgAgainstPerGame} format={dec} higherIsBetter={false} />
        <CompareRow label="Clean sheets" home={home.cleanSheetRate} away={away.cleanSheetRate} format={pctFmt} />
        <CompareRow label="Both teams scored" home={home.bttsRate} away={away.bttsRate} format={pctFmt} higherIsBetter={false} />
        {analysis ? (
          <>
            <CompareRow label="Model attack (venue)" home={analysis.home.strength.homeAttack} away={analysis.away.strength.awayAttack} format={ratio} />
            <CompareRow label="Model conceding (venue)" home={analysis.home.strength.homeDefence} away={analysis.away.strength.awayDefence} format={ratio} higherIsBetter={false} />
          </>
        ) : null}
      </TableBody>
    </Table>
  );
}

export function FormTable({ team, entries }: { team: TeamView; entries: readonly FormEntry[] }) {
  if (entries.length === 0) return <p className="text-sm text-muted-foreground">No finished matches recorded for {team.name}.</p>;
  return (
    <div className="space-y-3">
      <FormGuide results={entries.map((e) => e.result)} label={`${team.name} form`} />
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col">Date</TableHead>
            <TableHead scope="col">Opponent</TableHead>
            <TableHead scope="col" className="text-center">Score</TableHead>
            <TableHead scope="col" className="text-right">xG</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((e) => (
            <TableRow key={e.fixtureId}>
              <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateUtc(e.kickoffAt)}</TableCell>
              <TableCell>
                <span className="mr-1.5 text-xs text-muted-foreground">{e.venue === 'H' ? 'vs' : e.venue === 'A' ? '@' : 'N'}</span>
                <Link href={`/teams/${e.opponent.slug}`} className="hover:text-primary">
                  {e.opponent.name}
                </Link>
              </TableCell>
              <TableCell className="text-center font-semibold">
                <span className={cn('mr-1.5 inline-block w-4 text-xs', e.result === 'W' ? 'text-green-300' : e.result === 'L' ? 'text-red-300' : 'text-slate-300')}>{e.result}</span>
                {e.goalsFor}–{e.goalsAgainst}
              </TableCell>
              <TableCell className="text-right text-muted-foreground">{e.xgFor !== null && e.xgAgainst !== null ? `${decimal(e.xgFor)}–${decimal(e.xgAgainst)}` : '—'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function HeadToHeadPanel({ h2h, homeName, awayName }: { h2h: HeadToHead; homeName: string; awayName: string }) {
  if (h2h.matches.length === 0) return <p className="text-sm text-muted-foreground">No previous meetings in the database.</p>;
  const { summary } = h2h;
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-home/10 p-3">
          <dt className="truncate text-xs text-muted-foreground">{homeName} wins</dt>
          <dd className="text-xl font-semibold tabular-nums">{summary.homeTeamWins}</dd>
        </div>
        <div className="rounded-lg bg-draw/15 p-3">
          <dt className="text-xs text-muted-foreground">Draws</dt>
          <dd className="text-xl font-semibold tabular-nums">{summary.draws}</dd>
        </div>
        <div className="rounded-lg bg-away/10 p-3">
          <dt className="truncate text-xs text-muted-foreground">{awayName} wins</dt>
          <dd className="text-xl font-semibold tabular-nums">{summary.awayTeamWins}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        Last {summary.played} meetings · goals {summary.homeTeamGoals}–{summary.awayTeamGoals}
      </p>
      <ul className="divide-y divide-border/60 text-sm">
        {h2h.matches.map((m) => (
          <li key={m.fixtureId} className="flex items-center justify-between gap-3 py-2">
            <span className="whitespace-nowrap text-xs text-muted-foreground">{formatDateUtc(m.kickoffAt)}</span>
            <span className="flex-1 truncate text-right">{m.home.name}</span>
            <span className="w-12 text-center font-semibold tabular-nums">
              {m.homeGoals}–{m.awayGoals}
            </span>
            <span className="flex-1 truncate">{m.away.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
