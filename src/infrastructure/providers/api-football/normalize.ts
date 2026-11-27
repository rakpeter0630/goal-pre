/**
 * Pure functions turning raw API-Football items into GoalPredict models.
 *
 * Rules:
 *  - Missing or unusable values become `null`. Nothing is defaulted or estimated.
 *  - An item that cannot be normalised is reported as skipped (with a reason)
 *    rather than failing the whole batch.
 */
import type { z } from 'zod';
import type { ProviderBatch, SkippedRecord } from '@/application/ports/football-data-provider';
import type {
  FixtureDetails,
  FixtureLineup,
  FixtureStatus,
  IsoDateTime,
  LineupPlayer,
  MatchResult,
  ProviderFixture,
  ProviderInjury,
  ProviderLeague,
  ProviderSeason,
  ProviderStanding,
  ProviderTeam,
  ScorePair,
  StandingRecord,
  TeamMatchStatistics,
  TeamRef,
} from '@/domain/football/models';
import {
  fixtureItemSchema,
  injuryItemSchema,
  leagueItemSchema,
  lineupItemSchema,
  seasonSchema,
  standingRowSchema,
  standingsItemSchema,
  statisticsItemSchema,
  teamItemSchema,
  type teamRefSchema,
  type RawFixtureItem,
  type RawScore,
  type RawStandingRecord,
} from './schemas';

export type Normalized<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly skipped: SkippedRecord };

const ok = <T>(value: T): Normalized<T> => ({ ok: true, value });
const skip = <T>(externalId: string | null, reason: string): Normalized<T> => ({
  ok: false,
  skipped: { externalId, reason },
});

export function normalizeBatch<T>(raw: readonly unknown[], normalize: (item: unknown) => Normalized<T>): ProviderBatch<T> {
  const items: T[] = [];
  const skipped: SkippedRecord[] = [];
  for (const entry of raw) {
    const result = normalize(entry);
    if (result.ok) items.push(result.value);
    else skipped.push(result.skipped);
  }
  return { items, skipped };
}

// ---------------------------------------------------------------------------
// Primitive helpers
// ---------------------------------------------------------------------------

const orNull = <T>(value: T | null | undefined): T | null => (value === undefined ? null : value);

function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Best-effort id extraction for skip reports on items that failed validation. */
function rawId(item: unknown, ...path: string[]): string | null {
  let current: unknown = item;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return null;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === 'number' || typeof current === 'string' ? String(current) : null;
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

function scorePair(score: RawScore | null | undefined): ScorePair | null {
  const home = score?.home;
  const away = score?.away;
  return typeof home === 'number' && typeof away === 'number' ? { home, away } : null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function toIsoDateTime(timestamp: number | null | undefined, fallback: string | null | undefined): IsoDateTime | null {
  if (typeof timestamp === 'number' && Number.isFinite(timestamp)) {
    return new Date(timestamp * 1000).toISOString();
  }
  if (fallback) {
    const parsed = Date.parse(fallback);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return null;
}

function teamRef(raw: z.infer<typeof teamRefSchema>): TeamRef {
  return { externalId: String(raw.id), name: raw.name.trim(), logoUrl: nonEmpty(raw.logo) };
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

const STATUS_MAP: Readonly<Record<string, FixtureStatus>> = {
  TBD: 'scheduled', // kickoff time to be defined
  NS: 'scheduled',
  '1H': 'live',
  HT: 'live',
  '2H': 'live',
  ET: 'live',
  BT: 'live', // break before extra time
  P: 'live', // penalty shoot-out in progress
  LIVE: 'live',
  INT: 'suspended', // interrupted
  SUSP: 'suspended',
  FT: 'finished',
  AET: 'finished',
  PEN: 'finished',
  PST: 'postponed',
  CANC: 'cancelled',
  ABD: 'abandoned',
  AWD: 'awarded', // technical loss
  WO: 'awarded', // walkover
};

export function mapFixtureStatus(code: string): FixtureStatus | null {
  return STATUS_MAP[code.toUpperCase()] ?? null;
}

/** Provider status codes for the `status` query parameter. */
export const UPCOMING_STATUS_CODES = ['TBD', 'NS'] as const;
export const COMPLETED_STATUS_CODES = ['FT', 'AET', 'PEN', 'AWD', 'WO'] as const;

// ---------------------------------------------------------------------------
// Leagues & seasons
// ---------------------------------------------------------------------------

export function seasonLabel(year: number, startDate: string, endDate: string): string {
  const startYear = Number(startDate.slice(0, 4));
  const endYear = Number(endDate.slice(0, 4));
  return endYear > startYear ? `${year}/${String((year + 1) % 100).padStart(2, '0')}` : String(year);
}

export function normalizeSeason(raw: unknown, leagueExternalId: string): Normalized<ProviderSeason> {
  const parsed = seasonSchema.safeParse(raw);
  if (!parsed.success) return skip(`${leagueExternalId}:${rawId(raw, 'year') ?? '?'}`, describeIssues(parsed.error));
  const s = parsed.data;
  if (!ISO_DATE.test(s.start) || !ISO_DATE.test(s.end)) {
    return skip(`${leagueExternalId}:${s.year}`, `invalid season dates ${s.start}..${s.end}`);
  }
  const fixtures = s.coverage?.fixtures;
  return ok({
    leagueExternalId,
    year: s.year,
    label: seasonLabel(s.year, s.start, s.end),
    startDate: s.start,
    endDate: s.end,
    isCurrent: s.current,
    coverage: {
      fixtureEvents: orNull(fixtures?.events),
      lineups: orNull(fixtures?.lineups),
      fixtureStatistics: orNull(fixtures?.statistics_fixtures),
      playerStatistics: orNull(fixtures?.statistics_players),
      standings: orNull(s.coverage?.standings),
      injuries: orNull(s.coverage?.injuries),
    },
  });
}

export function normalizeLeague(raw: unknown): Normalized<ProviderLeague> {
  const parsed = leagueItemSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw, 'league', 'id'), describeIssues(parsed.error));
  const { league, country, seasons } = parsed.data;
  const externalId = String(league.id);

  const type = league.type?.toLowerCase();
  // Seasons that fail validation are dropped; the league itself is still usable.
  const normalizedSeasons = (seasons ?? [])
    .map((season) => normalizeSeason(season, externalId))
    .flatMap((result) => (result.ok ? [result.value] : []));

  return ok({
    externalId,
    name: league.name.trim(),
    providerType: type === 'league' ? 'league' : type === 'cup' ? 'cup' : 'unknown',
    countryName: nonEmpty(country?.name),
    countryCode: nonEmpty(country?.code),
    logoUrl: nonEmpty(league.logo),
    seasons: normalizedSeasons,
  });
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

export function normalizeTeam(raw: unknown): Normalized<ProviderTeam> {
  const parsed = teamItemSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw, 'team', 'id'), describeIssues(parsed.error));
  const { team, venue } = parsed.data;

  const venueName = nonEmpty(venue?.name);
  const hasVenue = venue && (venue.id != null || venueName !== null);

  return ok({
    externalId: String(team.id),
    name: team.name.trim(),
    logoUrl: nonEmpty(team.logo),
    code: nonEmpty(team.code)?.toUpperCase() ?? null,
    countryName: nonEmpty(team.country),
    founded: orNull(team.founded),
    isNationalTeam: orNull(team.national),
    venue: hasVenue
      ? {
          externalId: venue.id == null ? null : String(venue.id),
          name: venueName,
          city: nonEmpty(venue.city),
          capacity: orNull(venue.capacity),
        }
      : null,
  });
}

// ---------------------------------------------------------------------------
// Fixtures & results
// ---------------------------------------------------------------------------

const MATCHDAY_ROUND = /^(regular season|league stage|league phase|group stage|group [a-z])\s*-\s*(\d+)$/i;

export function parseMatchday(round: string | null): number | null {
  if (!round) return null;
  const match = MATCHDAY_ROUND.exec(round.trim());
  const value = match?.[2] === undefined ? Number.NaN : Number(match[2]);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * Builds the result of a finished/awarded fixture.
 *
 * API-Football semantics:
 *   score.fulltime  = score at the end of regulation time
 *   score.extratime = goals scored during extra time only
 *   score.penalty   = shoot-out score
 *   goals           = total goals including extra time (excluding shoot-out)
 *
 * When the regulation-time score cannot be determined (e.g. an AET match with
 * no `fulltime`), the result is null instead of guessed.
 */
export function buildMatchResult(item: RawFixtureItem, status: FixtureStatus): MatchResult | null {
  if (status !== 'finished' && status !== 'awarded') return null;

  const code = item.fixture.status.short.toUpperCase();
  const wentToExtraTime = code === 'AET' || code === 'PEN';
  const goals = scorePair(item.goals);

  const regulationTime = scorePair(item.score?.fulltime) ?? (wentToExtraTime ? null : goals);
  if (!regulationTime) return null;

  const rawHalfTime = scorePair(item.score?.halftime);
  // A half-time score above the full-time score is inconsistent provider data: drop it.
  const halfTime =
    rawHalfTime && rawHalfTime.home <= regulationTime.home && rawHalfTime.away <= regulationTime.away
      ? rawHalfTime
      : null;

  let afterExtraTime: ScorePair | null = null;
  if (wentToExtraTime) {
    const extraOnly = scorePair(item.score?.extratime);
    const candidate =
      goals ?? (extraOnly ? { home: regulationTime.home + extraOnly.home, away: regulationTime.away + extraOnly.away } : null);
    if (candidate && candidate.home >= regulationTime.home && candidate.away >= regulationTime.away) {
      afterExtraTime = candidate;
    }
  }

  return {
    regulationTime,
    halfTime,
    afterExtraTime,
    penalties: code === 'PEN' ? scorePair(item.score?.penalty) : null,
  };
}

function fixtureFromParsed(item: RawFixtureItem): Normalized<ProviderFixture> {
  const externalId = String(item.fixture.id);
  const status = mapFixtureStatus(item.fixture.status.short);
  if (!status) return skip(externalId, `unknown fixture status "${item.fixture.status.short}"`);

  const kickoffAt = toIsoDateTime(item.fixture.timestamp, item.fixture.date);
  if (!kickoffAt) return skip(externalId, `invalid kickoff date "${item.fixture.date}"`);

  if (item.teams.home.id === item.teams.away.id) return skip(externalId, 'home and away team are identical');

  const round = nonEmpty(item.league.round);
  return ok({
    externalId,
    leagueExternalId: String(item.league.id),
    seasonYear: item.league.season,
    round,
    matchday: parseMatchday(round),
    kickoffAt,
    status,
    providerStatusCode: item.fixture.status.short,
    elapsedMinutes: orNull(item.fixture.status.elapsed),
    venueName: nonEmpty(item.fixture.venue?.name),
    venueCity: nonEmpty(item.fixture.venue?.city),
    referee: nonEmpty(item.fixture.referee),
    homeTeam: teamRef(item.teams.home),
    awayTeam: teamRef(item.teams.away),
    result: buildMatchResult(item, status),
  });
}

export function normalizeFixture(raw: unknown): Normalized<ProviderFixture> {
  const parsed = fixtureItemSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw, 'fixture', 'id'), describeIssues(parsed.error));
  return fixtureFromParsed(parsed.data);
}

/** For `/fixtures?ids=` responses, which embed statistics and lineups. */
export function normalizeFixtureDetails(raw: unknown): Normalized<FixtureDetails> {
  const parsed = fixtureItemSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw, 'fixture', 'id'), describeIssues(parsed.error));

  const fixture = fixtureFromParsed(parsed.data);
  if (!fixture.ok) return fixture;

  const fixtureExternalId = fixture.value.externalId;
  const statistics = normalizeBatch(parsed.data.statistics ?? [], (s) => normalizeTeamStatistics(s, fixtureExternalId));
  const lineups = normalizeBatch(parsed.data.lineups ?? [], (l) => normalizeLineup(l, fixtureExternalId));

  return ok({ fixture: fixture.value, statistics: statistics.items, lineups: lineups.items });
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

const NUMERIC = /^-?\d+(\.\d+)?$/;

/** Parses `12`, `"12"`, `"55%"`, `"1.43"`. Anything else (incl. null) is null. */
export function parseStatValue(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/%$/, '').trim();
  return NUMERIC.test(cleaned) ? Number(cleaned) : null;
}

type StatKey = Exclude<keyof TeamMatchStatistics, 'fixtureExternalId' | 'teamExternalId'>;

const STAT_TYPES: Readonly<Record<string, StatKey>> = {
  'expected_goals': 'expectedGoals',
  'total shots': 'shots',
  'shots on goal': 'shotsOnTarget',
  'shots off goal': 'shotsOffTarget',
  'blocked shots': 'blockedShots',
  'ball possession': 'possessionPct',
  'total passes': 'passes',
  'passes accurate': 'accuratePasses',
  'passes %': 'passAccuracyPct',
  'corner kicks': 'corners',
  'fouls': 'fouls',
  'offsides': 'offsides',
  'yellow cards': 'yellowCards',
  'red cards': 'redCards',
  'goalkeeper saves': 'saves',
};

const PERCENT_KEYS: ReadonlySet<StatKey> = new Set(['possessionPct', 'passAccuracyPct']);
const DECIMAL_KEYS: ReadonlySet<StatKey> = new Set(['expectedGoals', 'possessionPct', 'passAccuracyPct']);

export function normalizeTeamStatistics(raw: unknown, fixtureExternalId: string): Normalized<TeamMatchStatistics> {
  const parsed = statisticsItemSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw, 'team', 'id'), describeIssues(parsed.error));

  const values: Record<StatKey, number | null> = {
    expectedGoals: null,
    shots: null,
    shotsOnTarget: null,
    shotsOffTarget: null,
    blockedShots: null,
    possessionPct: null,
    passes: null,
    accuratePasses: null,
    passAccuracyPct: null,
    corners: null,
    fouls: null,
    offsides: null,
    yellowCards: null,
    redCards: null,
    saves: null,
  };

  for (const { type, value } of parsed.data.statistics) {
    const key = STAT_TYPES[type.trim().toLowerCase()];
    if (!key) continue;
    const parsedValue = parseStatValue(value);
    if (parsedValue === null || parsedValue < 0) continue;
    if (PERCENT_KEYS.has(key) && parsedValue > 100) continue;
    if (!DECIMAL_KEYS.has(key) && !Number.isInteger(parsedValue)) continue;
    values[key] = parsedValue;
  }

  return ok({ fixtureExternalId, teamExternalId: String(parsed.data.team.id), ...values });
}

// ---------------------------------------------------------------------------
// Lineups
// ---------------------------------------------------------------------------

type RawLineupPlayers = z.infer<typeof lineupItemSchema>['startXI'];

function lineupPlayers(players: RawLineupPlayers): LineupPlayer[] {
  return (players ?? []).map(({ player }) => ({
    externalId: player.id == null ? null : String(player.id),
    name: player.name.trim(),
    shirtNumber: orNull(player.number),
    position: nonEmpty(player.pos),
    grid: nonEmpty(player.grid),
  }));
}

export function normalizeLineup(raw: unknown, fixtureExternalId: string): Normalized<FixtureLineup> {
  const parsed = lineupItemSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw, 'team', 'id'), describeIssues(parsed.error));
  const lineup = parsed.data;
  return ok({
    fixtureExternalId,
    team: teamRef(lineup.team),
    formation: nonEmpty(lineup.formation),
    coachName: nonEmpty(lineup.coach?.name),
    startingXI: lineupPlayers(lineup.startXI),
    substitutes: lineupPlayers(lineup.substitutes),
  });
}

// ---------------------------------------------------------------------------
// Standings
// ---------------------------------------------------------------------------

function standingRecord(raw: RawStandingRecord): StandingRecord {
  return {
    played: orNull(raw.played),
    won: orNull(raw.win),
    drawn: orNull(raw.draw),
    lost: orNull(raw.lose),
    goalsFor: orNull(raw.goals?.for),
    goalsAgainst: orNull(raw.goals?.against),
  };
}

/** Flattens a `/standings` response (one item per league, one array per table). */
export function normalizeStandings(raw: readonly unknown[]): ProviderBatch<ProviderStanding> {
  const items: ProviderStanding[] = [];
  const skipped: SkippedRecord[] = [];

  for (const entry of raw) {
    const parsed = standingsItemSchema.safeParse(entry);
    if (!parsed.success) {
      skipped.push({ externalId: rawId(entry, 'league', 'id'), reason: describeIssues(parsed.error) });
      continue;
    }
    const { id, season, standings } = parsed.data.league;
    const multipleTables = standings.length > 1;

    for (const table of standings) {
      for (const row of table) {
        const r = standingRowSchema.safeParse(row);
        if (!r.success) {
          skipped.push({ externalId: rawId(row, 'team', 'id'), reason: describeIssues(r.error) });
          continue;
        }
        const s = r.data;
        items.push({
          leagueExternalId: String(id),
          seasonYear: season,
          group: multipleTables ? nonEmpty(s.group) : null,
          rank: s.rank,
          team: teamRef(s.team),
          points: orNull(s.points),
          goalDifference: orNull(s.goalsDiff),
          form: nonEmpty(s.form),
          description: nonEmpty(s.description),
          overall: standingRecord(s.all),
          home: s.home ? standingRecord(s.home) : null,
          away: s.away ? standingRecord(s.away) : null,
          updatedAt: toIsoDateTime(null, s.update),
        });
      }
    }
  }
  return { items, skipped };
}

// ---------------------------------------------------------------------------
// Injuries
// ---------------------------------------------------------------------------

export function normalizeInjury(raw: unknown): Normalized<ProviderInjury> {
  const parsed = injuryItemSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw, 'player', 'id'), describeIssues(parsed.error));
  const { player, team, fixture } = parsed.data;
  return ok({
    playerExternalId: player.id == null ? null : String(player.id),
    playerName: player.name.trim(),
    team: teamRef(team),
    fixtureExternalId: fixture?.id == null ? null : String(fixture.id),
    type: nonEmpty(player.type),
    reason: nonEmpty(player.reason),
    date: toIsoDateTime(fixture?.timestamp, fixture?.date),
  });
}
