/**
 * Pure functions turning raw football-data.org v4 items into GoalPredict models.
 *
 * Same rules as the API-Football normaliser: missing values become `null`, and
 * an item that cannot be normalised is reported as skipped instead of failing
 * the whole batch.
 *
 * Competitions are identified by their code (`PL`, `CL`, ...), teams and
 * matches by their numeric id. A season's year is the year it starts in.
 */
import type { z } from 'zod';
import type { ProviderBatch, SkippedRecord } from '@/application/ports/football-data-provider';
import type {
  FixtureStatus,
  MatchResult,
  ProviderFixture,
  ProviderLeague,
  ProviderSeason,
  ProviderTeam,
  ScorePair,
  TeamRef,
} from '@/domain/football/models';
import { competitionSchema, matchSchema, teamSchema, type RawMatch, type RawScore, type RawSeason } from './schemas';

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

function rawId(item: unknown): string | null {
  if (typeof item !== 'object' || item === null) return null;
  const value = (item as Record<string, unknown>)['id'];
  return typeof value === 'number' || typeof value === 'string' ? String(value) : null;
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

export function seasonYear(season: Pick<RawSeason, 'startDate'>): number {
  return Number(season.startDate.slice(0, 4));
}

/** The competition key used everywhere as `leagueExternalId`. */
export function competitionKey(competition: { readonly id: number; readonly code?: string | null | undefined }): string {
  return nonEmpty(competition.code) ?? String(competition.id);
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

const STATUS_MAP: Readonly<Record<string, FixtureStatus>> = {
  SCHEDULED: 'scheduled', // kickoff time not confirmed yet
  TIMED: 'scheduled',
  IN_PLAY: 'live',
  PAUSED: 'live', // half-time
  LIVE: 'live',
  EXTRA_TIME: 'live',
  PENALTY_SHOOTOUT: 'live',
  FINISHED: 'finished',
  SUSPENDED: 'suspended',
  POSTPONED: 'postponed',
  CANCELLED: 'cancelled',
  AWARDED: 'awarded',
};

export function mapMatchStatus(code: string): FixtureStatus | null {
  return STATUS_MAP[code.toUpperCase()] ?? null;
}

/** Provider status codes for the `status` query parameter. */
export const UPCOMING_STATUS_CODES = ['SCHEDULED', 'TIMED'] as const;
export const COMPLETED_STATUS_CODES = ['FINISHED', 'AWARDED'] as const;

// ---------------------------------------------------------------------------
// Competitions & seasons
// ---------------------------------------------------------------------------

export function seasonLabel(year: number, startDate: string, endDate: string): string {
  const startYear = Number(startDate.slice(0, 4));
  const endYear = Number(endDate.slice(0, 4));
  return endYear > startYear ? `${year}/${String((year + 1) % 100).padStart(2, '0')}` : String(year);
}

function normalizeSeason(raw: RawSeason, leagueExternalId: string, isCurrent: boolean): ProviderSeason | null {
  if (!ISO_DATE.test(raw.startDate) || !ISO_DATE.test(raw.endDate)) return null;
  const year = seasonYear(raw);
  return {
    leagueExternalId,
    year,
    label: seasonLabel(year, raw.startDate, raw.endDate),
    startDate: raw.startDate,
    endDate: raw.endDate,
    isCurrent,
    // Free tier: fixtures, results and standings only.
    coverage: {
      fixtureEvents: false,
      lineups: false,
      fixtureStatistics: false,
      playerStatistics: false,
      standings: true,
      injuries: false,
    },
  };
}

/** The competition list only carries the current season, which is all the sync needs. */
export function normalizeCompetition(raw: unknown): Normalized<ProviderLeague> {
  const parsed = competitionSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw), describeIssues(parsed.error));
  const competition = parsed.data;
  const externalId = competitionKey(competition);
  const current = competition.currentSeason ? normalizeSeason(competition.currentSeason, externalId, true) : null;
  const type = competition.type?.toUpperCase();

  return ok({
    externalId,
    name: competition.name.trim(),
    providerType: type === 'LEAGUE' ? 'league' : type === 'CUP' ? 'cup' : 'unknown',
    countryName: nonEmpty(competition.area?.name),
    countryCode: nonEmpty(competition.area?.code),
    logoUrl: nonEmpty(competition.emblem),
    seasons: current ? [current] : [],
  });
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

export function normalizeTeam(raw: unknown): Normalized<ProviderTeam> {
  const parsed = teamSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw), describeIssues(parsed.error));
  const team = parsed.data;
  const venueName = nonEmpty(team.venue);

  return ok({
    externalId: String(team.id),
    name: team.name.trim(),
    logoUrl: nonEmpty(team.crest),
    code: nonEmpty(team.tla)?.toUpperCase() ?? null,
    countryName: nonEmpty(team.area?.name),
    founded: orNull(team.founded),
    isNationalTeam: null,
    venue: venueName ? { externalId: null, name: venueName, city: null, capacity: null } : null,
  });
}

// ---------------------------------------------------------------------------
// Matches & results
// ---------------------------------------------------------------------------

const MATCHDAY_STAGES = new Set(['REGULAR_SEASON', 'LEAGUE_STAGE', 'GROUP_STAGE']);

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((word) => (word ? word[0]!.toUpperCase() + word.slice(1) : word))
    .join(' ');
}

/** Mirrors API-Football's round names (`Regular Season - 12`, `Group A - 3`, `Round Of 16`). */
export function roundName(match: Pick<RawMatch, 'stage' | 'group' | 'matchday'>): string | null {
  const stage = nonEmpty(match.stage)?.toUpperCase();
  if (!stage) return null;
  const matchday = match.matchday ?? null;
  if (stage === 'GROUP_STAGE' && match.group) {
    const group = titleCase(match.group);
    return matchday === null ? group : `${group} - ${matchday}`;
  }
  const name = titleCase(stage);
  return MATCHDAY_STAGES.has(stage) && matchday !== null ? `${name} - ${matchday}` : name;
}

/**
 * football-data.org scores:
 *   duration     = REGULAR | EXTRA_TIME | PENALTY_SHOOTOUT
 *   fullTime     = final score (after extra time; includes shoot-out goals for PENALTY_SHOOTOUT)
 *   regularTime  = score after 90 minutes, present only when the match went beyond it
 *   extraTime    = goals scored in extra time only
 *   penalties    = shoot-out score
 *
 * When the regulation-time score cannot be determined, the result is null instead of guessed.
 */
export function buildMatchResult(match: RawMatch, status: FixtureStatus): MatchResult | null {
  if (status !== 'finished' && status !== 'awarded') return null;
  const score = match.score;
  const duration = score?.duration?.toUpperCase() ?? 'REGULAR';
  const wentToExtraTime = duration !== 'REGULAR';

  const regulationTime = wentToExtraTime ? scorePair(score?.regularTime) : scorePair(score?.fullTime);
  if (!regulationTime) return null;

  const rawHalfTime = scorePair(score?.halfTime);
  // A half-time score above the full-time score is inconsistent provider data: drop it.
  const halfTime =
    rawHalfTime && rawHalfTime.home <= regulationTime.home && rawHalfTime.away <= regulationTime.away ? rawHalfTime : null;

  const extraOnly = wentToExtraTime ? scorePair(score?.extraTime) : null;
  const afterExtraTime = extraOnly
    ? { home: regulationTime.home + extraOnly.home, away: regulationTime.away + extraOnly.away }
    : null;

  return {
    regulationTime,
    halfTime,
    afterExtraTime,
    penalties: duration === 'PENALTY_SHOOTOUT' ? scorePair(score?.penalties) : null,
  };
}

function teamRef(raw: RawMatch['homeTeam']): TeamRef | null {
  const name = nonEmpty(raw.name);
  if (raw.id == null || !name) return null;
  return { externalId: String(raw.id), name, logoUrl: nonEmpty(raw.crest) };
}

export function normalizeMatch(raw: unknown): Normalized<ProviderFixture> {
  const parsed = matchSchema.safeParse(raw);
  if (!parsed.success) return skip(rawId(raw), describeIssues(parsed.error));
  const match = parsed.data;
  const externalId = String(match.id);

  const status = mapMatchStatus(match.status);
  if (!status) return skip(externalId, `unknown match status "${match.status}"`);

  const kickoff = Date.parse(match.utcDate);
  if (Number.isNaN(kickoff)) return skip(externalId, `invalid kickoff date "${match.utcDate}"`);

  const homeTeam = teamRef(match.homeTeam);
  const awayTeam = teamRef(match.awayTeam);
  if (!homeTeam || !awayTeam) return skip(externalId, 'participants not known yet');
  if (homeTeam.externalId === awayTeam.externalId) return skip(externalId, 'home and away team are identical');

  const stage = nonEmpty(match.stage)?.toUpperCase() ?? null;
  return ok({
    externalId,
    leagueExternalId: competitionKey(match.competition),
    seasonYear: seasonYear(match.season),
    round: roundName(match),
    matchday: stage && MATCHDAY_STAGES.has(stage) ? orNull(match.matchday) : null,
    kickoffAt: new Date(kickoff).toISOString(),
    status,
    providerStatusCode: match.status,
    elapsedMinutes: null,
    venueName: null,
    venueCity: null,
    referee: nonEmpty(match.referees?.find((r) => r.type?.toUpperCase() === 'REFEREE')?.name),
    homeTeam,
    awayTeam,
    result: buildMatchResult(match, status),
  });
}
