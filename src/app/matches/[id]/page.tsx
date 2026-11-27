import { CheckCircle2, XCircle } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getMatchDetail, MATCH_FORM_WINDOW } from '@/application/views/queries';
import { ExplanationPanel, FormTable, HeadToHeadPanel, ScoreMatrix, TeamComparison, TopScores } from '@/components/football/analysis-panels';
import { LocalTime } from '@/components/football/local-time';
import { EmptyState, FormGuide, Freshness, ProbabilityBar, StatusBadge, TeamCrest, XgComparison } from '@/components/football/primitives';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { decimal, OUTCOME_LABEL, percent } from '@/lib/format';
import { getNow, getTables } from '@/server/data';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const view = await getMatchDetail(await getTables(), (await params).id, getNow());
  return { title: view ? `${view.fixture.home.name} vs ${view.fixture.away.name}` : 'Match' };
}

const SECTIONS = [
  ['prediction', 'Prediction'],
  ['explanation', 'Explanation'],
  ['scores', 'Exact scores'],
  ['comparison', 'Comparison'],
  ['form', 'Form'],
  ['h2h', 'Head-to-head'],
  ['freshness', 'Data freshness'],
] as const;

export default async function MatchPage({ params }: Props) {
  const now = getNow();
  const view = await getMatchDetail(await getTables(), (await params).id, now);
  if (!view) notFound();
  const { fixture, prediction: detail, evaluation } = view;
  const prediction = fixture.prediction;
  const { home, away } = fixture;

  return (
    <div className="space-y-6">
      {/* Match header */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3 text-xs text-muted-foreground">
          <span>
            <Link href={`/leagues/${fixture.league.slug}`} className="hover:text-primary">{fixture.league.name}</Link>
            {fixture.round ? ` · ${fixture.round}` : ''}
          </span>
          <span className="flex items-center gap-2">
            <StatusBadge status={fixture.status} />
            <LocalTime iso={fixture.kickoffAt} withDate />
            {view.venueName ? <span className="hidden sm:inline">· {view.venueName}{view.venueCity ? `, ${view.venueCity}` : ''}</span> : null}
            {view.neutralVenue ? <Badge variant="info">Neutral venue</Badge> : null}
          </span>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-6 sm:gap-6 sm:px-8">
          <div className="flex flex-col items-center gap-2 text-center sm:flex-row sm:text-left">
            <TeamCrest team={home} size="lg" />
            <div className="min-w-0">
              <h1 className="text-base font-semibold sm:text-xl">
                <Link href={`/teams/${home.slug}`} className="hover:text-primary">{home.name}</Link>
              </h1>
              <FormGuide results={fixture.form.home} label={`${home.name} form`} className="mt-1 justify-center sm:justify-start" />
            </div>
          </div>
          <div className="text-center">
            {fixture.result ? (
              <p className="text-3xl font-bold tabular-nums sm:text-4xl" aria-label={`Final score ${fixture.result.home} to ${fixture.result.away}`}>
                {fixture.result.home}–{fixture.result.away}
              </p>
            ) : (
              <p className="text-lg font-medium text-muted-foreground">vs</p>
            )}
            {prediction ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Predicted <span className="font-semibold text-foreground">{prediction.score.home}–{prediction.score.away}</span>
              </p>
            ) : null}
          </div>
          <div className="flex flex-col items-center gap-2 text-center sm:flex-row-reverse sm:text-right">
            <TeamCrest team={away} size="lg" />
            <div className="min-w-0">
              <p className="text-base font-semibold sm:text-xl">
                <Link href={`/teams/${away.slug}`} className="hover:text-primary">{away.name}</Link>
              </p>
              <FormGuide results={fixture.form.away} label={`${away.name} form`} className="mt-1 justify-center sm:justify-end" />
            </div>
          </div>
        </div>
      </Card>

      <nav aria-label="Sections" className="sticky top-16 z-20 -mx-4 overflow-x-auto border-b border-border bg-background/90 px-4 backdrop-blur sm:mx-0 sm:rounded-lg sm:border sm:px-2">
        <ul className="flex w-max gap-1 py-2">
          {SECTIONS.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">{label}</a>
            </li>
          ))}
        </ul>
      </nav>

      {evaluation ? (
        <Alert tone={evaluation.outcomeCorrect ? 'success' : 'info'} title="How the prediction did">
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1">
              {evaluation.outcomeCorrect ? <CheckCircle2 className="size-4 text-primary" aria-hidden /> : <XCircle className="size-4 text-red-300" aria-hidden />}
              1X2 {evaluation.outcomeCorrect ? 'correct' : 'incorrect'} (predicted {OUTCOME_LABEL[evaluation.predictedOutcome].toLowerCase()})
            </span>
            <span>Exact score {evaluation.exactScoreCorrect ? 'correct' : 'missed'}</span>
            <span>Brier {decimal(evaluation.brier, 3)}</span>
            <span>Log loss {decimal(evaluation.logLoss, 3)}</span>
          </p>
        </Alert>
      ) : null}

      {/* Prediction */}
      <section id="prediction" aria-labelledby="prediction-heading" className="scroll-mt-32">
        <Card>
          <CardHeader>
            <CardTitle id="prediction-heading">Prediction</CardTitle>
            <CardDescription>
              {prediction ? <>Model {prediction.modelVersion} · published {prediction.publishedAt ? <LocalTime iso={prediction.publishedAt} withDate /> : 'n/a'}</> : 'No prediction has been published for this match.'}
            </CardDescription>
          </CardHeader>
          {prediction ? (
            <CardContent className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-5">
                <div>
                  <h3 className="mb-2 text-sm font-medium text-muted-foreground">Match result probabilities</h3>
                  <ProbabilityBar probabilities={prediction.probabilities} homeLabel={home.name} awayLabel={away.name} size="lg" />
                </div>
                <dl className="grid grid-cols-3 gap-3 text-center">
                  {(['home', 'draw', 'away'] as const).map((k) => (
                    <div key={k} className="rounded-lg border border-border bg-elevated/50 p-3">
                      <dt className="text-xs text-muted-foreground">{k === 'home' ? home.name : k === 'away' ? away.name : 'Draw'}</dt>
                      <dd className="text-xl font-semibold tabular-nums">{percent(prediction.probabilities[k], 1)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="space-y-5">
                <div>
                  <h3 className="mb-2 text-sm font-medium text-muted-foreground">Expected goals (model)</h3>
                  <XgComparison home={prediction.expectedGoals.home} away={prediction.expectedGoals.away} homeLabel={home.name} awayLabel={away.name} />
                </div>
                <dl className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-lg border border-border bg-elevated/50 p-3">
                    <dt className="text-xs text-muted-foreground">Most likely</dt>
                    <dd className="text-xl font-semibold tabular-nums">{prediction.score.home}–{prediction.score.away}</dd>
                  </div>
                  <div className="rounded-lg border border-border bg-elevated/50 p-3">
                    <dt className="text-xs text-muted-foreground">Over 2.5 goals</dt>
                    <dd className="text-xl font-semibold tabular-nums">{percent(prediction.over25)}</dd>
                  </div>
                  <div className="rounded-lg border border-border bg-elevated/50 p-3">
                    <dt className="text-xs text-muted-foreground">Both teams score</dt>
                    <dd className="text-xl font-semibold tabular-nums">{percent(prediction.btts)}</dd>
                  </div>
                </dl>
              </div>
            </CardContent>
          ) : null}
        </Card>
      </section>

      {/* Explanation */}
      <section id="explanation" aria-labelledby="explanation-heading" className="scroll-mt-32">
        <Card>
          <CardHeader>
            <CardTitle id="explanation-heading">Why the model expects this</CardTitle>
            <CardDescription>Each multiplier below contributes to the expected goals. Text is generated from the computed values, not written by hand or by an AI.</CardDescription>
          </CardHeader>
          <CardContent>
            {detail?.analysis && prediction ? (
              <ExplanationPanel analysis={detail.analysis} homeName={home.name} awayName={away.name} expectedGoals={prediction.expectedGoals} />
            ) : (
              <EmptyState title="Explanation unavailable">{prediction ? 'The stored explanation could not be read.' : 'No prediction published.'}</EmptyState>
            )}
          </CardContent>
        </Card>
      </section>

      {/* Exact scores */}
      <section id="scores" aria-labelledby="scores-heading" className="scroll-mt-32">
        <Card>
          <CardHeader>
            <CardTitle id="scores-heading">Exact score probabilities</CardTitle>
          </CardHeader>
          <CardContent>
            {detail ? (
              <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <ScoreMatrix grid={detail.grid} homeName={home.name} awayName={away.name} />
                <div>
                  <h3 className="mb-3 text-sm font-medium text-muted-foreground">Most likely scores</h3>
                  <TopScores scores={detail.topScores} />
                </div>
              </div>
            ) : (
              <EmptyState title="No score probabilities published" />
            )}
          </CardContent>
        </Card>
      </section>

      {/* Comparison */}
      <section id="comparison" aria-labelledby="comparison-heading" className="scroll-mt-32">
        <Card>
          <CardHeader>
            <CardTitle id="comparison-heading">Team comparison</CardTitle>
          </CardHeader>
          <CardContent>
            <TeamComparison home={view.comparison.home} away={view.comparison.away} homeName={home.name} awayName={away.name} analysis={detail?.analysis ?? null} window={view.comparison.sampleSize} />
          </CardContent>
        </Card>
      </section>

      {/* Form */}
      <section id="form" aria-labelledby="form-heading" className="scroll-mt-32">
        <h2 id="form-heading" className="mb-3 text-lg font-semibold">Recent form <span className="text-sm font-normal text-muted-foreground">(last {MATCH_FORM_WINDOW} before kick-off)</span></h2>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>{home.name}</CardTitle></CardHeader>
            <CardContent><FormTable team={home} entries={view.form.home} /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{away.name}</CardTitle></CardHeader>
            <CardContent><FormTable team={away} entries={view.form.away} /></CardContent>
          </Card>
        </div>
      </section>

      {/* Head-to-head */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section id="h2h" aria-labelledby="h2h-heading" className="scroll-mt-32">
          <Card className="h-full">
            <CardHeader><CardTitle id="h2h-heading">Head-to-head</CardTitle></CardHeader>
            <CardContent><HeadToHeadPanel h2h={view.headToHead} homeName={home.name} awayName={away.name} /></CardContent>
          </Card>
        </section>

        {/* Freshness */}
        <section id="freshness" aria-labelledby="freshness-heading" className="scroll-mt-32">
          <Card className="h-full">
            <CardHeader>
              <CardTitle id="freshness-heading">Data freshness</CardTitle>
              <CardDescription>When each part of this page was last updated from the data provider or the model.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-3">
                <Freshness label="Fixture details synced" at={view.freshness.fixtureSyncedAt} now={now} staleAfterHours={fixture.status === 'scheduled' ? 12 : 48} />
                <Freshness label="Prediction generated" at={view.freshness.predictionGeneratedAt} now={now} staleAfterHours={72} />
                {fixture.status === 'finished' ? (
                  <>
                    <Freshness label="Final result recorded" at={view.freshness.resultUpdatedAt} now={now} staleAfterHours={24 * 365} />
                    <Freshness label="Match statistics synced" at={view.freshness.detailsSyncedAt} now={now} staleAfterHours={24 * 365} />
                  </>
                ) : null}
              </ul>
              {fixture.status === 'finished' && (view.matchStats.home || view.matchStats.away) ? (
                <dl className="mt-5 grid grid-cols-3 gap-2 border-t border-border pt-4 text-center text-sm">
                  <dt className="col-span-3 text-xs text-muted-foreground">Match statistics ({home.name} – {away.name})</dt>
                  <dd className="tabular-nums">xG {decimal(view.matchStats.home?.expectedGoals ?? null)} – {decimal(view.matchStats.away?.expectedGoals ?? null)}</dd>
                  <dd className="tabular-nums">Shots {view.matchStats.home?.shots ?? '—'} – {view.matchStats.away?.shots ?? '—'}</dd>
                  <dd className="tabular-nums">On target {view.matchStats.home?.shotsOnTarget ?? '—'} – {view.matchStats.away?.shotsOnTarget ?? '—'}</dd>
                </dl>
              ) : null}
            </CardContent>
          </Card>
        </section>
      </div>
    </div>
  );
}
