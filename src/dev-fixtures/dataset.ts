/**
 * DEVELOPMENT FIXTURES. NOT REAL FOOTBALL DATA.
 *
 * Builds a simulated dataset for local UI work when GOALPREDICT_DATA_SOURCE=fixtures.
 * The server refuses this mode in production (see config/env.web.ts).
 *
 * Teams are fictional and results are sampled from Poisson distributions. No
 * prediction number is hand-written: every prediction, scoreline probability
 * and evaluation comes from running the real engine over the simulated history,
 * using only matches before the prediction time (as in a backtest).
 */
import type {
  FixtureRecord,
  HistoryRecord,
  LeagueRecord,
  PredictionRecord,
  ResultRecord,
  ScoreRecord,
  SeasonRecord,
  SyncLogRecord,
  TeamRecord,
  TeamStatsRecord,
} from '@/application/ports/read-tables';
import { toPredictionDraftRecord } from '@/application/predictions/prediction-record';
import { resolveConfig } from '@/domain/predictions/engine/config';
import { fitForDate, predictMatch } from '@/domain/predictions/engine/predict';
import type { HistoricalMatch } from '@/domain/predictions/engine/types';
import { brierScore, logLoss, outcomeOf, predictedOutcome, rankedProbabilityScore } from '@/domain/predictions/evaluation/metrics';
import type { MemoryDataset } from '@/infrastructure/memory/memory-read-tables';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const KICKOFF_HOURS = [12.5, 15, 15, 17.5, 20];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function samplePoisson(lambda: number, random: () => number): number {
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= random();
  } while (p > limit);
  return k - 1;
}

const slugify = (s: string) =>
  s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

let idCounter = 0;
const nextId = () => `00000000-0000-4000-8000-${(++idCounter).toString(16).padStart(12, '0')}`;

const LEAGUES = [
  { slug: 'premier-league', name: 'Premier League', shortName: 'EPL', country: 'England', home: 1.52, away: 1.22,
    teams: ['Northbridge FC', 'Riverside Athletic', 'Eastport City', 'Westvale Rovers', 'Kingsmere United', 'Ashford Town', 'Harrowgate Albion', 'Lymington Wanderers', 'Calder Vale', 'Portsea Rangers'] },
  { slug: 'la-liga', name: 'La Liga', shortName: 'La Liga', country: 'Spain', home: 1.42, away: 1.08,
    teams: ['Real Montaña', 'CD Costa Brava', 'Atlético Ribera', 'UD Sierra', 'Deportivo Alba', 'CF Valle Verde', 'Racing Puerto', 'SD Olivar', 'Celta Norte', 'Unión Meseta'] },
  { slug: 'bundesliga', name: 'Bundesliga', shortName: 'Bundesliga', country: 'Germany', home: 1.68, away: 1.33,
    teams: ['FC Rheinhafen', 'SV Waldstadt', 'Borussia Talheim', 'VfB Bergland', 'TSG Seeburg', 'Eintracht Nordau', '1. FC Moorbach', 'SC Weißfeld', 'Fortuna Elbtal', 'RB Auental'] },
] as const;

/** Double round-robin pairings (circle method). */
function schedule(teamIds: readonly string[]): [string, string][][] {
  const n = teamIds.length;
  const rotating = teamIds.slice(1);
  const rounds: [string, string][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const order = [teamIds[0] as string, ...rotating];
    rounds.push(
      Array.from({ length: n / 2 }, (_, i) => {
        const a = order[i] as string;
        const b = order[n - 1 - i] as string;
        return (r + i) % 2 === 0 ? [a, b] : [b, a];
      }),
    );
    rotating.unshift(rotating.pop() as string);
  }
  return [...rounds, ...rounds.map((pairs) => pairs.map(([h, a]) => [a, h] as [string, string]))];
}

export function buildDevDataset(now: Date, seed = 20261127): MemoryDataset {
  idCounter = 0;
  const random = mulberry32(seed);
  const today = Math.floor(now.getTime() / DAY) * DAY;
  const config = resolveConfig();

  const leagues: LeagueRecord[] = [];
  const seasons: SeasonRecord[] = [];
  const teams: TeamRecord[] = [];
  const fixtures: FixtureRecord[] = [];
  const results: ResultRecord[] = [];
  const teamStats: TeamStatsRecord[] = [];
  const predictions: MemoryDataset['predictions'][number][] = [];
  const scores = new Map<string, ScoreRecord[]>();
  const history: HistoryRecord[] = [];

  LEAGUES.forEach((def, leagueIndex) => {
    const league: LeagueRecord = {
      id: nextId(), slug: def.slug, name: def.name, shortName: def.shortName, type: 'domestic_league',
      countryName: def.country, logoUrl: null, displayOrder: (leagueIndex + 1) * 10,
    };
    leagues.push(league);

    const strengths = new Map<string, { attack: number; defence: number }>();
    const leagueTeams = def.teams.map((name, i) => {
      const spread = (def.teams.length - 1 - i) / (def.teams.length - 1) - 0.5; // +0.5 strongest .. -0.5 weakest
      const team: TeamRecord = {
        id: nextId(), slug: slugify(name), name, shortName: null, code: name.replace(/[^A-Z]/g, '').slice(0, 3) || null,
        logoUrl: null, venueName: `${name.split(' ')[0]} Park`, venueCity: name.split(' ')[0] ?? null,
      };
      strengths.set(team.id, {
        attack: Math.exp(spread * 0.7 + (random() - 0.5) * 0.15),
        defence: Math.exp(-spread * 0.6 + (random() - 0.5) * 0.15),
      });
      teams.push(team);
      return team;
    });

    const rounds = schedule(leagueTeams.map((t) => t.id));
    const currentRoundToday = 11;
    const previousStart = today - (currentRoundToday * 4 + 60 + rounds.length * 7) * DAY;

    const seasonDefs = [
      { name: 'Previous season', isCurrent: false, dayOf: (r: number) => previousStart + r * 7 * DAY },
      { name: 'Current season', isCurrent: true, dayOf: (r: number) => today + (r - currentRoundToday) * 4 * DAY + (leagueIndex === 2 && r !== currentRoundToday ? DAY : 0) },
    ];

    for (const s of seasonDefs) {
      const start = s.dayOf(0);
      const end = s.dayOf(rounds.length - 1);
      const year = new Date(start).getUTCFullYear();
      const season: SeasonRecord = {
        id: nextId(), leagueId: league.id, name: `${year}/${String((year + 1) % 100).padStart(2, '0')}`,
        startDate: new Date(start).toISOString().slice(0, 10), endDate: new Date(end).toISOString().slice(0, 10), isCurrent: s.isCurrent,
      };
      seasons.push(season);

      rounds.forEach((pairs, r) => {
        pairs.forEach(([homeId, awayId], i) => {
          const kickoff = s.dayOf(r) + (KICKOFF_HOURS[i % KICKOFF_HOURS.length] ?? 15) * HOUR;
          const elapsedMin = (now.getTime() - kickoff) / 60_000;
          const status: FixtureRecord['status'] = elapsedMin >= 115 ? 'finished' : elapsedMin >= 0 ? 'live' : 'scheduled';
          const home = leagueTeams.find((t) => t.id === homeId) as TeamRecord;
          const fixture: FixtureRecord = {
            id: nextId(), leagueId: league.id, seasonId: season.id, homeTeamId: homeId, awayTeamId: awayId,
            kickoffAt: new Date(kickoff).toISOString(), status, round: `Regular Season - ${r + 1}`,
            venueName: home.venueName, venueCity: home.venueCity, referee: null, neutralVenue: false,
            lastSyncedAt: new Date(Math.min(now.getTime(), kickoff + 3 * HOUR) - 2 * HOUR).toISOString(),
            detailsSyncedAt: status === 'finished' ? new Date(Math.min(now.getTime(), kickoff + 6 * HOUR)).toISOString() : null,
          };
          fixtures.push(fixture);

          if (status !== 'finished') return;
          const h = strengths.get(homeId) as { attack: number; defence: number };
          const a = strengths.get(awayId) as { attack: number; defence: number };
          const lambdaHome = def.home * h.attack * a.defence;
          const lambdaAway = def.away * a.attack * h.defence;
          const homeGoals = samplePoisson(lambdaHome, random);
          const awayGoals = samplePoisson(lambdaAway, random);
          results.push({
            fixtureId: fixture.id, homeGoals, awayGoals,
            homeGoalsHt: Math.min(homeGoals, samplePoisson(lambdaHome * 0.45, random)),
            awayGoalsHt: Math.min(awayGoals, samplePoisson(lambdaAway * 0.45, random)),
            homeGoalsEt: null, awayGoalsEt: null, homePenalties: null, awayPenalties: null,
            updatedAt: new Date(kickoff + 2 * HOUR).toISOString(),
          });
          // About 70% of matches get simulated xG; the rest have none, like real coverage gaps.
          const hasXg = random() < 0.7;
          for (const [teamId, lambda] of [[homeId, lambdaHome], [awayId, lambdaAway]] as const) {
            teamStats.push({
              fixtureId: fixture.id, teamId,
              expectedGoals: hasXg ? Number((lambda * (0.8 + random() * 0.4)).toFixed(2)) : null,
              shots: hasXg ? Math.round(lambda * 8 + random() * 4) : null,
              shotsOnTarget: hasXg ? Math.round(lambda * 3 + random() * 2) : null,
              possessionPct: null,
              corners: null,
            });
          }
        });
      });
    }
  });

  // --- Engine runs: predictions only ever see matches before their asOf time ---
  const resultById = new Map(results.map((r) => [r.fixtureId, r]));
  const xgByKey = new Map(teamStats.map((s) => [`${s.fixtureId}:${s.teamId}`, s.expectedGoals]));
  const historyFor = (leagueId: string): HistoricalMatch[] =>
    fixtures.flatMap((f) => {
      const r = resultById.get(f.id);
      if (f.leagueId !== leagueId || f.status !== 'finished' || !r) return [];
      return [{
        fixtureId: f.id, kickoffAt: f.kickoffAt, homeTeamId: f.homeTeamId, awayTeamId: f.awayTeamId,
        homeGoals: r.homeGoals, awayGoals: r.awayGoals,
        homeXg: xgByKey.get(`${f.id}:${f.homeTeamId}`) ?? null, awayXg: xgByKey.get(`${f.id}:${f.awayTeamId}`) ?? null,
      }];
    });

  for (const league of leagues) {
    const matches = historyFor(league.id);
    const candidates = fixtures.filter(
      (f) => f.leagueId === league.id && Date.parse(f.kickoffAt) >= today - 35 * DAY && Date.parse(f.kickoffAt) < today + 10 * DAY,
    );
    const byDay = new Map<number, FixtureRecord[]>();
    for (const f of candidates) {
      // Finished matches: predicted the night before. Upcoming ones: predicted now.
      const asOf = Date.parse(f.kickoffAt) <= now.getTime() ? Math.floor(Date.parse(f.kickoffAt) / DAY) * DAY : now.getTime();
      byDay.set(asOf, [...(byDay.get(asOf) ?? []), f]);
    }

    for (const [asOfMs, dayFixtures] of byDay) {
      const asOf = new Date(asOfMs);
      const { fitted } = fitForDate(matches, asOf, config);
      for (const f of dayFixtures) {
        const out = predictMatch([], { fixtureId: f.id, kickoffAt: f.kickoffAt, homeTeamId: f.homeTeamId, awayTeamId: f.awayTeamId, neutralVenue: false }, { asOf, config, fitted });
        if (!out.ok) continue;
        const record = toPredictionDraftRecord(out.prediction);
        const prediction: PredictionRecord & { status: 'published' } = {
          id: nextId(), fixtureId: f.id, modelName: record.modelName, modelVersion: record.modelVersion,
          expectedGoalsHome: record.expectedGoalsHome, expectedGoalsAway: record.expectedGoalsAway,
          probHome: record.probHomeWin, probDraw: record.probDraw, probAway: record.probAwayWin,
          scoreHome: record.mostLikelyHomeGoals, scoreAway: record.mostLikelyAwayGoals,
          probOver25: record.probOver25, probBtts: record.probBtts, analysis: record.analysis,
          generatedAt: record.generatedAt, publishedAt: new Date(asOfMs + 5 * 60_000).toISOString(), status: 'published',
        };
        predictions.push(prediction);
        scores.set(prediction.id, record.scores.map((s) => ({ homeGoals: s.homeGoals, awayGoals: s.awayGoals, probability: s.probability })));

        const r = resultById.get(f.id);
        if (f.status === 'finished' && r) {
          const p = out.prediction.probabilities;
          const actual = outcomeOf(r.homeGoals, r.awayGoals);
          history.push({
            predictionId: prediction.id, fixtureId: f.id, leagueId: f.leagueId, kickoffAt: f.kickoffAt,
            homeTeamId: f.homeTeamId, awayTeamId: f.awayTeamId, modelVersion: prediction.modelVersion,
            probHome: p.home, probDraw: p.draw, probAway: p.away,
            expectedGoalsHome: prediction.expectedGoalsHome, expectedGoalsAway: prediction.expectedGoalsAway,
            predictedOutcome: predictedOutcome(p), actualOutcome: actual,
            predictedScore: { home: prediction.scoreHome, away: prediction.scoreAway },
            actualScore: { home: r.homeGoals, away: r.awayGoals },
            outcomeCorrect: predictedOutcome(p) === actual,
            exactScoreCorrect: prediction.scoreHome === r.homeGoals && prediction.scoreAway === r.awayGoals,
            brier: brierScore(p, actual), logLoss: logLoss(p, actual), rps: rankedProbabilityScore(p, actual),
            evaluatedAt: new Date(Date.parse(f.kickoffAt) + 3 * HOUR).toISOString(),
          });
        }
      }
    }
  }

  const jobs = ['sync-fixtures', 'sync-match-details', 'sync-fixtures', 'sync-leagues', 'sync-teams'] as const;
  const syncLogs: SyncLogRecord[] = jobs.map((jobName, i) => {
    const started = now.getTime() - (i * 6 + 1) * HOUR;
    return {
      id: nextId(), provider: 'api-football', jobName, status: i === 2 ? 'partial' : 'success', triggeredBy: 'cron',
      startedAt: new Date(started).toISOString(), finishedAt: new Date(started + 4_200).toISOString(), durationMs: 4_200,
      requestCount: jobName === 'sync-fixtures' ? 3 : 1, recordsFetched: 40, recordsInserted: 2, recordsUpdated: 38,
      recordsFailed: i === 2 ? 1 : 0, quotaRemaining: 100 - 12 - i, errorMessage: i === 2 ? '1 unit(s) failed: sample failure (development data)' : null,
    };
  });

  return { leagues, seasons, teams, fixtures, results, teamStats, predictions, scores, history, syncLogs, apiRequestsToday: 12 };
}
