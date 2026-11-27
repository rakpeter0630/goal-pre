import Link from 'next/link';
import type { FixtureView, LeagueView } from '@/application/views/types';
import { Card } from '@/components/ui/card';
import { decimal, OUTCOME_LABEL, percent } from '@/lib/format';
import { cn } from '@/lib/utils';
import { LocalTime } from './local-time';
import { FormGuide, ProbabilityBar, StatusBadge, TeamCrest } from './primitives';

function TeamLine({ team, form, score, bold }: { team: FixtureView['home']; form: FixtureView['form']['home']; score: number | null; bold: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <TeamCrest team={team} />
      <div className="min-w-0 flex-1">
        <p className={cn('truncate text-sm', bold ? 'font-semibold text-foreground' : 'text-foreground/90')}>{team.name}</p>
        <FormGuide results={form} label={`${team.name} form`} className="mt-1" />
      </div>
      {score !== null ? <span className="w-6 text-right text-lg font-semibold tabular-nums">{score}</span> : null}
    </div>
  );
}

/** One fixture with its published prediction (if any). The whole card links to the match analysis. */
export function FixtureCard({ fixture, showLeague = true }: { fixture: FixtureView; showLeague?: boolean }) {
  const { prediction, result } = fixture;
  return (
    <Card className="relative flex flex-col gap-4 p-4 transition-colors hover:border-primary/40 focus-within:border-primary/60">
      <header className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{showLeague ? fixture.league.name : fixture.round ?? ''}</span>
        <span className="flex items-center gap-2">
          <StatusBadge status={fixture.status} />
          <LocalTime iso={fixture.kickoffAt} />
        </span>
      </header>

      <div className="space-y-3">
        <TeamLine team={fixture.home} form={fixture.form.home} score={result?.home ?? null} bold={!!result && result.home > result.away} />
        <TeamLine team={fixture.away} form={fixture.form.away} score={result?.away ?? null} bold={!!result && result.away > result.home} />
      </div>

      {prediction ? (
        <div className="space-y-3 border-t border-border pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              Predicted <span className="ml-1 text-sm font-semibold tabular-nums text-foreground">{prediction.score.home}–{prediction.score.away}</span>
            </span>
            <span className="text-muted-foreground">
              xG <span className="font-semibold tabular-nums text-foreground">{decimal(prediction.expectedGoals.home)} – {decimal(prediction.expectedGoals.away)}</span>
            </span>
          </div>
          <ProbabilityBar probabilities={prediction.probabilities} size="sm" homeLabel="1" awayLabel="2" />
        </div>
      ) : (
        <p className="border-t border-border pt-3 text-xs text-muted-foreground">No published prediction</p>
      )}

      <Link
        href={`/matches/${fixture.id}`}
        className="absolute inset-0 rounded-[var(--radius-card)]"
        aria-label={`${fixture.home.name} vs ${fixture.away.name} — match analysis${prediction ? `, favourite ${OUTCOME_LABEL[prediction.favourite.outcome].toLowerCase()} ${percent(prediction.favourite.probability)}` : ''}`}
      />
    </Card>
  );
}

/** Fixtures grouped by league, in league display order. */
export function FixturesByLeague({ fixtures, leagues }: { fixtures: readonly FixtureView[]; leagues: readonly LeagueView[] }) {
  const order = new Map(leagues.map((l, i) => [l.id, i]));
  const groups = new Map<string, FixtureView[]>();
  for (const f of fixtures) groups.set(f.league.id, [...(groups.get(f.league.id) ?? []), f]);
  const sorted = [...groups.values()].sort((a, b) => (order.get(a[0]?.league.id ?? '') ?? 99) - (order.get(b[0]?.league.id ?? '') ?? 99));
  return (
    <div className="space-y-8">
      {sorted.map((group) => {
        const league = group[0]?.league;
        if (!league) return null;
        return (
          <section key={league.id} aria-labelledby={`league-${league.id}`}>
            <div className="mb-3 flex items-baseline justify-between">
              <h3 id={`league-${league.id}`} className="text-sm font-semibold">
                <Link href={`/leagues/${league.slug}`} className="hover:text-primary">
                  {league.name}
                </Link>
                {league.countryName ? <span className="ml-2 font-normal text-muted-foreground">{league.countryName}</span> : null}
              </h3>
              <span className="text-xs text-muted-foreground">{group.length} matches</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {group.map((f) => (
                <FixtureCard key={f.id} fixture={f} showLeague={false} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
