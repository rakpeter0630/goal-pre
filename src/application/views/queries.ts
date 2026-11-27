/**
 * Page-level read models assembled from the ReadTables port.
 * Everything shown comes from stored records. Aggregates (standings,
 * per-game averages, accuracy) are computed from those records, and anything
 * missing stays null.
 */
import type { AdminReadTables, FixtureRecord, HistoryRecord, PredictionRecord, ReadTables, ResultRecord, TeamRecord, LeagueRecord, TeamStatsRecord } from '@/application/ports/read-tables';
import type { Outcome } from '@/domain/predictions/engine/types';
import { PRIMARY_PROVIDER } from '@/domain/football/models';
import { calibrationBuckets } from '@/domain/predictions/evaluation/metrics';
import { parseAnalysis } from './analysis';
import type {
  AccuracyTotals,
  AccuracyView,
  AdminDashboardView,
  FixtureView,
  FormEntry,
  FormLetter,
  HeadToHead,
  HistoryPageView,
  LeaguePageView,
  LeagueView,
  MatchDetailView,
  PredictionView,
  StandingRow,
  TeamPageView,
  TeamRecordSummary,
  TeamView,
} from './types';

const DAY_MS = 86_400_000;
const FORM_CARD_LENGTH = 5;
export const MATCH_FORM_WINDOW = 10;
const SCORE_GRID_SIZE = 6;

const unique = <T>(items: readonly T[]) => [...new Set(items)];
const byId = <T extends { id: string }>(items: readonly T[]) => new Map(items.map((i) => [i.id, i]));
const mean = (values: readonly number[]) => (values.length > 0 ? values.reduce((s, v) => s + v, 0) / values.length : null);

export const toLeagueView = (l: LeagueRecord): LeagueView => ({
  id: l.id,
  slug: l.slug,
  name: l.name,
  shortName: l.shortName,
  countryName: l.countryName,
  logoUrl: l.logoUrl,
});

export const toTeamView = (t: TeamRecord): TeamView => ({ id: t.id, slug: t.slug, name: t.name, shortName: t.shortName, logoUrl: t.logoUrl });

export function toPredictionView(p: PredictionRecord): PredictionView {
  const probabilities = { home: p.probHome, draw: p.probDraw, away: p.probAway };
  const outcome: Outcome = p.probHome >= p.probDraw && p.probHome >= p.probAway ? 'home' : p.probDraw >= p.probAway ? 'draw' : 'away';
  return {
    id: p.id,
    modelVersion: p.modelVersion,
    generatedAt: p.generatedAt,
    publishedAt: p.publishedAt,
    expectedGoals: { home: p.expectedGoalsHome, away: p.expectedGoalsAway },
    probabilities,
    score: { home: p.scoreHome, away: p.scoreAway },
    over25: p.probOver25,
    btts: p.probBtts,
    favourite: { outcome, probability: probabilities[outcome] },
  };
}

function letter(goalsFor: number, goalsAgainst: number): FormLetter {
  return goalsFor > goalsAgainst ? 'W' : goalsFor === goalsAgainst ? 'D' : 'L';
}

/** Form entries for one team from finished fixtures (newest first). */
function formEntries(
  teamId: string,
  fixtures: readonly FixtureRecord[],
  results: ReadonlyMap<string, ResultRecord>,
  teams: ReadonlyMap<string, TeamRecord>,
  stats: readonly TeamStatsRecord[],
): FormEntry[] {
  const xg = new Map(stats.map((s) => [`${s.fixtureId}:${s.teamId}`, s.expectedGoals]));
  return fixtures.flatMap((f) => {
    const r = results.get(f.id);
    if (!r || (f.homeTeamId !== teamId && f.awayTeamId !== teamId)) return [];
    const isHome = f.homeTeamId === teamId;
    const opponent = teams.get(isHome ? f.awayTeamId : f.homeTeamId);
    if (!opponent) return [];
    const goalsFor = isHome ? r.homeGoals : r.awayGoals;
    const goalsAgainst = isHome ? r.awayGoals : r.homeGoals;
    return [
      {
        fixtureId: f.id,
        kickoffAt: f.kickoffAt,
        opponent: toTeamView(opponent),
        venue: f.neutralVenue ? 'N' : isHome ? 'H' : 'A',
        goalsFor,
        goalsAgainst,
        result: letter(goalsFor, goalsAgainst),
        xgFor: xg.get(`${f.id}:${teamId}`) ?? null,
        xgAgainst: xg.get(`${f.id}:${isHome ? f.awayTeamId : f.homeTeamId}`) ?? null,
      },
    ];
  });
}

export function summarise(entries: readonly FormEntry[]): TeamRecordSummary {
  const n = entries.length;
  const won = entries.filter((e) => e.result === 'W').length;
  const drawn = entries.filter((e) => e.result === 'D').length;
  const withXg = entries.filter((e) => e.xgFor !== null && e.xgAgainst !== null);
  const rate = (count: number) => (n > 0 ? count / n : null);
  return {
    played: n,
    won,
    drawn,
    lost: n - won - drawn,
    goalsForPerGame: mean(entries.map((e) => e.goalsFor)),
    goalsAgainstPerGame: mean(entries.map((e) => e.goalsAgainst)),
    pointsPerGame: rate(won * 3 + drawn),
    cleanSheetRate: rate(entries.filter((e) => e.goalsAgainst === 0).length),
    bttsRate: rate(entries.filter((e) => e.goalsFor > 0 && e.goalsAgainst > 0).length),
    xgForPerGame: mean(withXg.map((e) => e.xgFor ?? 0)),
    xgAgainstPerGame: mean(withXg.map((e) => e.xgAgainst ?? 0)),
    xgMatches: withXg.length,
  };
}

// ---------------------------------------------------------------------------
// Fixture cards
// ---------------------------------------------------------------------------

async function recentFormLetters(t: ReadTables, teamIds: readonly string[], before: string): Promise<Map<string, FormLetter[]>> {
  const form = new Map<string, FormLetter[]>();
  if (teamIds.length === 0) return form;
  const finished = await t.fixtures({
    teamIds,
    statuses: ['finished'],
    to: before,
    order: 'desc',
    limit: Math.min(600, teamIds.length * FORM_CARD_LENGTH * 3),
  });
  const results = new Map((await t.results(finished.map((f) => f.id))).map((r) => [r.fixtureId, r]));
  const wanted = new Set(teamIds);
  for (const f of finished) {
    const r = results.get(f.id);
    if (!r) continue;
    for (const [teamId, gf, ga] of [
      [f.homeTeamId, r.homeGoals, r.awayGoals],
      [f.awayTeamId, r.awayGoals, r.homeGoals],
    ] as const) {
      if (!wanted.has(teamId)) continue;
      const list = form.get(teamId) ?? [];
      if (list.length < FORM_CARD_LENGTH) list.push(letter(gf, ga));
      form.set(teamId, list);
    }
  }
  return form;
}

export async function buildFixtureViews(
  t: ReadTables,
  fixtures: readonly FixtureRecord[],
  options: { readonly withForm: boolean; readonly now: Date },
): Promise<FixtureView[]> {
  if (fixtures.length === 0) return [];
  const teamIds = unique(fixtures.flatMap((f) => [f.homeTeamId, f.awayTeamId]));
  const fixtureIds = fixtures.map((f) => f.id);

  const [teams, leagues, predictions, results, form] = await Promise.all([
    t.teams({ ids: teamIds }),
    t.leagues({ ids: unique(fixtures.map((f) => f.leagueId)) }),
    t.publishedPredictions(fixtureIds),
    t.results(fixtureIds),
    options.withForm ? recentFormLetters(t, teamIds, options.now.toISOString()) : Promise.resolve(new Map<string, FormLetter[]>()),
  ]);

  const teamMap = byId(teams);
  const leagueMap = byId(leagues);
  const predictionMap = new Map(predictions.map((p) => [p.fixtureId, p]));
  const resultMap = new Map(results.map((r) => [r.fixtureId, r]));

  return fixtures.flatMap((f) => {
    const home = teamMap.get(f.homeTeamId);
    const away = teamMap.get(f.awayTeamId);
    const league = leagueMap.get(f.leagueId);
    if (!home || !away || !league) return [];
    const result = resultMap.get(f.id);
    const prediction = predictionMap.get(f.id);
    return [
      {
        id: f.id,
        kickoffAt: f.kickoffAt,
        status: f.status,
        round: f.round,
        league: toLeagueView(league),
        home: toTeamView(home),
        away: toTeamView(away),
        result: result ? { home: result.homeGoals, away: result.awayGoals } : null,
        prediction: prediction ? toPredictionView(prediction) : null,
        form: { home: form.get(home.id) ?? [], away: form.get(away.id) ?? [] },
      },
    ];
  });
}

export async function listLeagues(t: ReadTables): Promise<LeagueView[]> {
  return (await t.leagues()).sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name)).map(toLeagueView);
}

async function leagueIdForSlug(t: ReadTables, slug: string | undefined): Promise<string | null | undefined> {
  if (!slug) return undefined;
  return (await t.leagues({ slug }))[0]?.id ?? null;
}

export async function getFixturesInRange(
  t: ReadTables,
  query: { readonly from: Date; readonly to: Date; readonly leagueSlug?: string; readonly limit?: number; readonly now: Date },
): Promise<FixtureView[]> {
  const leagueId = await leagueIdForSlug(t, query.leagueSlug);
  if (leagueId === null) return [];
  const fixtures = await t.fixtures({
    from: query.from.toISOString(),
    to: query.to.toISOString(),
    ...(leagueId ? { leagueIds: [leagueId] } : {}),
    order: 'asc',
    limit: query.limit ?? 200,
  });
  return buildFixtureViews(t, fixtures, { withForm: true, now: query.now });
}

/** Upcoming fixtures with the most decisive published predictions. */
export async function getTopPredictions(t: ReadTables, query: { readonly from: Date; readonly to: Date; readonly limit: number; readonly now: Date }): Promise<FixtureView[]> {
  const fixtures = await t.fixtures({ from: query.from.toISOString(), to: query.to.toISOString(), statuses: ['scheduled'], order: 'asc', limit: 200 });
  const predicted = new Set((await t.publishedPredictions(fixtures.map((f) => f.id))).map((p) => p.fixtureId));
  const views = await buildFixtureViews(t, fixtures.filter((f) => predicted.has(f.id)), { withForm: true, now: query.now });
  return views
    .filter((v) => v.prediction !== null)
    .sort((a, b) => (b.prediction?.favourite.probability ?? 0) - (a.prediction?.favourite.probability ?? 0))
    .slice(0, query.limit);
}

// ---------------------------------------------------------------------------
// Accuracy
// ---------------------------------------------------------------------------

export function accuracyTotals(rows: readonly HistoryRecord[]): AccuracyTotals {
  const rps = rows.flatMap((r) => (r.rps === null ? [] : [r.rps]));
  return {
    evaluated: rows.length,
    outcomeAccuracy: mean(rows.map((r) => (r.outcomeCorrect ? 1 : 0))),
    exactScoreAccuracy: mean(rows.map((r) => (r.exactScoreCorrect ? 1 : 0))),
    brier: mean(rows.map((r) => r.brier)),
    logLoss: mean(rows.map((r) => r.logLoss)),
    rps: mean(rps),
  };
}

function weekStart(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

export const ACCURACY_ROW_LIMIT = 5000;

export async function getAccuracy(t: ReadTables, query: { readonly leagueSlug?: string } = {}): Promise<AccuracyView> {
  const leagueId = await leagueIdForSlug(t, query.leagueSlug);
  if (leagueId === null) {
    return { totals: accuracyTotals([]), byLeague: [], byModelVersion: [], trend: [], calibration: calibrationBuckets([]), truncated: false };
  }
  const { rows, total } = await t.predictionHistory({ ...(leagueId ? { leagueId } : {}), limit: ACCURACY_ROW_LIMIT, offset: 0 });

  const leagues = byId(await t.leagues({ ids: unique(rows.map((r) => r.leagueId)) }));
  const groups = new Map<string, HistoryRecord[]>();
  for (const r of rows) groups.set(r.leagueId, [...(groups.get(r.leagueId) ?? []), r]);
  const byLeague = [...groups.entries()].flatMap(([id, list]) => {
    const league = leagues.get(id);
    return league ? [{ league: toLeagueView(league), ...accuracyTotals(list) }] : [];
  });

  const weeks = new Map<string, HistoryRecord[]>();
  for (const r of rows) weeks.set(weekStart(r.kickoffAt), [...(weeks.get(weekStart(r.kickoffAt)) ?? []), r]);
  const trend = [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, list]) => ({
      weekStart: week,
      evaluated: list.length,
      outcomeAccuracy: mean(list.map((r) => (r.outcomeCorrect ? 1 : 0))) ?? 0,
      brier: mean(list.map((r) => r.brier)) ?? 0,
    }));

  const versions = new Map<string, HistoryRecord[]>();
  for (const r of rows) versions.set(r.modelVersion, [...(versions.get(r.modelVersion) ?? []), r]);
  const byModelVersion = [...versions.entries()].map(([modelVersion, list]) => ({ modelVersion, ...accuracyTotals(list) })).sort((a, b) => b.evaluated - a.evaluated);

  return {
    totals: accuracyTotals(rows),
    byLeague: byLeague.sort((a, b) => b.evaluated - a.evaluated),
    byModelVersion,
    trend,
    calibration: calibrationBuckets(rows.map((r) => ({ probabilities: { home: r.probHome, draw: r.probDraw, away: r.probAway }, actual: r.actualOutcome }))),
    truncated: total > rows.length,
  };
}

export async function getPredictionHistory(
  t: ReadTables,
  query: { readonly page: number; readonly pageSize: number; readonly leagueSlug?: string; readonly outcome?: 'correct' | 'incorrect' },
): Promise<HistoryPageView> {
  const page = Math.max(1, Math.floor(query.page));
  const leagueId = await leagueIdForSlug(t, query.leagueSlug);
  if (leagueId === null) return { rows: [], total: 0, page, pageSize: query.pageSize };

  const { rows, total } = await t.predictionHistory({
    ...(leagueId ? { leagueId } : {}),
    ...(query.outcome ? { outcomeCorrect: query.outcome === 'correct' } : {}),
    limit: query.pageSize,
    offset: (page - 1) * query.pageSize,
  });
  const [teams, leagues] = await Promise.all([
    t.teams({ ids: unique(rows.flatMap((r) => [r.homeTeamId, r.awayTeamId])) }),
    t.leagues({ ids: unique(rows.map((r) => r.leagueId)) }),
  ]);
  const teamMap = byId(teams);
  const leagueMap = byId(leagues);
  return {
    rows: rows.flatMap((r) => {
      const home = teamMap.get(r.homeTeamId);
      const away = teamMap.get(r.awayTeamId);
      const league = leagueMap.get(r.leagueId);
      return home && away && league ? [{ ...r, home: toTeamView(home), away: toTeamView(away), league: toLeagueView(league) }] : [];
    }),
    total,
    page,
    pageSize: query.pageSize,
  };
}

// ---------------------------------------------------------------------------
// League & team pages
// ---------------------------------------------------------------------------

export function computeStandings(fixtures: readonly FixtureRecord[], results: ReadonlyMap<string, ResultRecord>, teams: ReadonlyMap<string, TeamRecord>): StandingRow[] {
  const rows = new Map<string, { won: number; drawn: number; lost: number; gf: number; ga: number; form: FormLetter[] }>();
  const sorted = [...fixtures].sort((a, b) => Date.parse(b.kickoffAt) - Date.parse(a.kickoffAt));
  for (const f of sorted) {
    const r = results.get(f.id);
    if (!r) continue;
    for (const [teamId, gf, ga] of [
      [f.homeTeamId, r.homeGoals, r.awayGoals],
      [f.awayTeamId, r.awayGoals, r.homeGoals],
    ] as const) {
      const row = rows.get(teamId) ?? { won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, form: [] };
      const l = letter(gf, ga);
      if (l === 'W') row.won++;
      else if (l === 'D') row.drawn++;
      else row.lost++;
      row.gf += gf;
      row.ga += ga;
      if (row.form.length < FORM_CARD_LENGTH) row.form.push(l);
      rows.set(teamId, row);
    }
  }
  return [...rows.entries()]
    .flatMap(([teamId, r]) => {
      const team = teams.get(teamId);
      if (!team) return [];
      return [{
        position: 0,
        team: toTeamView(team),
        played: r.won + r.drawn + r.lost,
        won: r.won,
        drawn: r.drawn,
        lost: r.lost,
        goalsFor: r.gf,
        goalsAgainst: r.ga,
        goalDifference: r.gf - r.ga,
        points: r.won * 3 + r.drawn,
        form: r.form,
      }];
    })
    .sort((a, b) => b.points - a.points || b.goalDifference - a.goalDifference || b.goalsFor - a.goalsFor || a.team.name.localeCompare(b.team.name))
    .map((row, i) => ({ ...row, position: i + 1 }));
}

export async function getLeaguePage(t: ReadTables, slug: string, now: Date): Promise<LeaguePageView | null> {
  const league = (await t.leagues({ slug }))[0];
  if (!league) return null;
  const season = await t.currentSeason(league.id);

  const [seasonFixtures, upcomingRecords, history] = await Promise.all([
    season ? t.fixtures({ seasonId: season.id, statuses: ['finished'], to: now.toISOString(), order: 'desc', limit: 1000 }) : Promise.resolve([]),
    t.fixtures({ leagueIds: [league.id], from: now.toISOString(), statuses: ['scheduled'], order: 'asc', limit: 10 }),
    t.predictionHistory({ leagueId: league.id, limit: ACCURACY_ROW_LIMIT, offset: 0 }),
  ]);
  const [results, teams] = await Promise.all([
    t.results(seasonFixtures.map((f) => f.id)),
    t.teams({ ids: unique(seasonFixtures.flatMap((f) => [f.homeTeamId, f.awayTeamId])) }),
  ]);

  const [upcoming, recent] = await Promise.all([
    buildFixtureViews(t, upcomingRecords, { withForm: true, now }),
    buildFixtureViews(t, seasonFixtures.slice(0, 10), { withForm: false, now }),
  ]);

  return {
    league: toLeagueView(league),
    season: season ? { id: season.id, name: season.name } : null,
    standings: computeStandings(seasonFixtures, new Map(results.map((r) => [r.fixtureId, r])), byId(teams)),
    upcoming,
    recent,
    accuracy: accuracyTotals(history.rows),
  };
}

export async function getTeamPage(t: ReadTables, slug: string, now: Date): Promise<TeamPageView | null> {
  const team = (await t.teams({ slug }))[0];
  if (!team) return null;

  const [finished, upcomingRecords] = await Promise.all([
    t.fixtures({ teamIds: [team.id], statuses: ['finished'], to: now.toISOString(), order: 'desc', limit: 38 }),
    t.fixtures({ teamIds: [team.id], from: now.toISOString(), statuses: ['scheduled'], order: 'asc', limit: 5 }),
  ]);
  const ids = finished.map((f) => f.id);
  const [results, stats, opponents, leagues, upcoming] = await Promise.all([
    t.results(ids),
    t.teamStats(ids),
    t.teams({ ids: unique(finished.flatMap((f) => [f.homeTeamId, f.awayTeamId])) }),
    t.leagues({ ids: unique([...finished, ...upcomingRecords].map((f) => f.leagueId)) }),
    buildFixtureViews(t, upcomingRecords, { withForm: true, now }),
  ]);
  const entries = formEntries(team.id, finished, new Map(results.map((r) => [r.fixtureId, r])), byId(opponents), stats);

  return {
    team: { ...toTeamView(team), venueName: team.venueName, venueCity: team.venueCity },
    leagues: leagues.map(toLeagueView),
    recent: entries.slice(0, MATCH_FORM_WINDOW),
    upcoming,
    overall: summarise(entries),
    home: summarise(entries.filter((e) => e.venue === 'H')),
    away: summarise(entries.filter((e) => e.venue === 'A')),
  };
}

// ---------------------------------------------------------------------------
// Match detail
// ---------------------------------------------------------------------------

export async function getMatchDetail(t: ReadTables, fixtureId: string, now: Date): Promise<MatchDetailView | null> {
  const fixture = (await t.fixtures({ ids: [fixtureId], order: 'asc', limit: 1 }))[0];
  if (!fixture) return null;
  const [view] = await buildFixtureViews(t, [fixture], { withForm: true, now });
  if (!view) return null;

  const before = fixture.kickoffAt;
  const [homeRecent, awayRecent, h2hRecords, resultRows, matchStats, predictions, evaluation] = await Promise.all([
    t.fixtures({ teamIds: [fixture.homeTeamId], statuses: ['finished'], to: before, order: 'desc', limit: MATCH_FORM_WINDOW }),
    t.fixtures({ teamIds: [fixture.awayTeamId], statuses: ['finished'], to: before, order: 'desc', limit: MATCH_FORM_WINDOW }),
    t.fixtures({ between: [fixture.homeTeamId, fixture.awayTeamId], statuses: ['finished'], to: before, order: 'desc', limit: 10 }),
    t.results([fixture.id]),
    t.teamStats([fixture.id]),
    t.publishedPredictions([fixture.id]),
    t.predictionHistory({ fixtureIds: [fixture.id], limit: 1, offset: 0 }),
  ]);

  const formFixtures = [...homeRecent, ...awayRecent, ...h2hRecords];
  const formIds = unique(formFixtures.map((f) => f.id));
  const [formResults, formStats, formTeams] = await Promise.all([
    t.results(formIds),
    t.teamStats(formIds),
    t.teams({ ids: unique(formFixtures.flatMap((f) => [f.homeTeamId, f.awayTeamId])) }),
  ]);
  const resultMap = new Map(formResults.map((r) => [r.fixtureId, r]));
  const teamMap = byId(formTeams);
  const homeForm = formEntries(fixture.homeTeamId, homeRecent, resultMap, teamMap, formStats);
  const awayForm = formEntries(fixture.awayTeamId, awayRecent, resultMap, teamMap, formStats);

  const h2hMatches = h2hRecords.flatMap((f) => {
    const r = resultMap.get(f.id);
    const home = teamMap.get(f.homeTeamId);
    const away = teamMap.get(f.awayTeamId);
    return r && home && away ? [{ fixtureId: f.id, kickoffAt: f.kickoffAt, home: toTeamView(home), away: toTeamView(away), homeGoals: r.homeGoals, awayGoals: r.awayGoals }] : [];
  });
  const h2hSummary = h2hMatches.reduce(
    (acc, m) => {
      const homeIsHome = m.home.id === fixture.homeTeamId;
      const forHome = homeIsHome ? m.homeGoals : m.awayGoals;
      const forAway = homeIsHome ? m.awayGoals : m.homeGoals;
      return {
        played: acc.played + 1,
        homeTeamWins: acc.homeTeamWins + (forHome > forAway ? 1 : 0),
        draws: acc.draws + (forHome === forAway ? 1 : 0),
        awayTeamWins: acc.awayTeamWins + (forAway > forHome ? 1 : 0),
        homeTeamGoals: acc.homeTeamGoals + forHome,
        awayTeamGoals: acc.awayTeamGoals + forAway,
      };
    },
    { played: 0, homeTeamWins: 0, draws: 0, awayTeamWins: 0, homeTeamGoals: 0, awayTeamGoals: 0 },
  );
  const headToHead: HeadToHead = { matches: h2hMatches, summary: h2hSummary };

  const prediction = predictions[0];
  let predictionDetail: MatchDetailView['prediction'] = null;
  if (prediction) {
    const scores = await t.predictionScores(prediction.id);
    const grid = Array.from({ length: SCORE_GRID_SIZE }, (_, h) =>
      Array.from({ length: SCORE_GRID_SIZE }, (_, a) => scores.find((s) => s.homeGoals === h && s.awayGoals === a)?.probability ?? null),
    );
    predictionDetail = {
      topScores: [...scores]
        .sort((a, b) => b.probability - a.probability)
        .slice(0, 10)
        .map((s) => ({ home: s.homeGoals, away: s.awayGoals, probability: s.probability })),
      grid,
      analysis: parseAnalysis(prediction.analysis),
    };
  }

  const result = resultRows[0] ?? null;
  return {
    fixture: view,
    venueName: fixture.venueName,
    venueCity: fixture.venueCity,
    referee: fixture.referee,
    neutralVenue: fixture.neutralVenue,
    resultDetail: result,
    matchStats: {
      home: matchStats.find((s) => s.teamId === fixture.homeTeamId) ?? null,
      away: matchStats.find((s) => s.teamId === fixture.awayTeamId) ?? null,
    },
    prediction: predictionDetail,
    form: { home: homeForm, away: awayForm },
    comparison: { home: summarise(homeForm), away: summarise(awayForm), sampleSize: MATCH_FORM_WINDOW },
    headToHead,
    evaluation: evaluation.rows[0] ?? null,
    freshness: {
      fixtureSyncedAt: fixture.lastSyncedAt,
      detailsSyncedAt: fixture.detailsSyncedAt,
      predictionGeneratedAt: prediction?.generatedAt ?? null,
      predictionPublishedAt: prediction?.publishedAt ?? null,
      resultUpdatedAt: result?.updatedAt ?? null,
    },
  };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export async function getAdminDashboard(
  t: ReadTables,
  admin: AdminReadTables,
  options: { readonly now: Date; readonly dailyLimit: number },
): Promise<AdminDashboardView> {
  const [syncLogs, apiRequestsToday, upcomingRecords] = await Promise.all([
    admin.syncLogs(30),
    admin.apiRequestsToday(PRIMARY_PROVIDER),
    t.fixtures({ from: options.now.toISOString(), to: new Date(options.now.getTime() + 7 * DAY_MS).toISOString(), statuses: ['scheduled'], order: 'asc', limit: 300 }),
  ]);
  const upcoming = await buildFixtureViews(t, upcomingRecords, { withForm: false, now: options.now });
  const lastSuccessByJob: Record<string, string | null> = {};
  for (const job of ['sync-leagues', 'sync-teams', 'sync-fixtures', 'sync-match-details']) {
    lastSuccessByJob[job] = syncLogs.find((l) => l.jobName === job && l.status === 'success')?.finishedAt ?? null;
  }
  return {
    syncLogs,
    apiRequestsToday,
    dailyLimit: options.dailyLimit,
    upcomingFixtures: upcoming.length,
    upcomingWithPrediction: upcoming.filter((f) => f.prediction).length,
    missingPredictions: upcoming.filter((f) => !f.prediction).slice(0, 12),
    lastSuccessByJob,
  };
}
