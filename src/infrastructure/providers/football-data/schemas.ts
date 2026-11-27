/**
 * Zod schemas for football-data.org v4 responses.
 *
 * Deliberately lenient: anything the provider may omit is `nullish()`, so
 * the normaliser can decide what is missing. Unknown keys are stripped.
 */
import { z } from 'zod';

const id = z.number().int();
const int = z.number().int().nullish();
const text = z.string().nullish();

const areaSchema = z.object({ name: text, code: text }).nullish();

export const seasonSchema = z.object({
  id,
  startDate: z.string(),
  endDate: z.string(),
  currentMatchday: int,
});
export type RawSeason = z.infer<typeof seasonSchema>;

// --- /competitions ----------------------------------------------------------

export const competitionSchema = z.object({
  id,
  name: z.string().min(1),
  code: text,
  type: text,
  emblem: text,
  area: areaSchema,
  currentSeason: seasonSchema.nullish(),
});

export const competitionsResponseSchema = z.object({ competitions: z.array(z.unknown()) });

// --- /competitions/{code}/teams --------------------------------------------

export const teamSchema = z.object({
  id,
  name: z.string().min(1),
  shortName: text,
  tla: text,
  crest: text,
  founded: int,
  venue: text,
  area: areaSchema,
});

export const teamsResponseSchema = z.object({ teams: z.array(z.unknown()) });

// --- /competitions/{code}/matches, /matches ---------------------------------

export const teamRefSchema = z.object({
  // null for knockout ties whose participants are not known yet
  id: z.number().int().nullish(),
  name: text,
  crest: text,
});

const scoreSchema = z.object({ home: int, away: int });
export type RawScore = z.infer<typeof scoreSchema>;

export const matchSchema = z.object({
  id,
  utcDate: z.string(),
  status: z.string(),
  matchday: int,
  stage: text,
  group: text,
  competition: z.object({ id, code: text }),
  season: seasonSchema,
  homeTeam: teamRefSchema,
  awayTeam: teamRefSchema,
  score: z
    .object({
      duration: text,
      fullTime: scoreSchema.nullish(),
      halfTime: scoreSchema.nullish(),
      regularTime: scoreSchema.nullish(),
      extraTime: scoreSchema.nullish(),
      penalties: scoreSchema.nullish(),
    })
    .nullish(),
  referees: z.array(z.object({ name: text, type: text })).nullish(),
});
export type RawMatch = z.infer<typeof matchSchema>;

export const matchesResponseSchema = z.object({ matches: z.array(z.unknown()) });

export const errorBodySchema = z.object({ message: text, errorCode: int }).partial();
