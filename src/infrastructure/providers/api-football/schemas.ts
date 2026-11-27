/**
 * Zod schemas for API-Football v3 responses.
 *
 * Deliberately lenient: anything the provider may omit is `nullish()`, so
 * the normaliser can decide what is missing. Unknown keys are stripped.
 */
import { z } from 'zod';

const id = z.number().int();
const int = z.number().int().nullish();
const text = z.string().nullish();
const flag = z.boolean().nullish();

export const envelopeSchema = z.object({
  errors: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).nullish(),
  results: z.number().nullish(),
  paging: z.object({ current: z.number().int(), total: z.number().int() }).nullish(),
  response: z.array(z.unknown()),
});
export type RawEnvelope = z.infer<typeof envelopeSchema>;

export const teamRefSchema = z.object({
  id,
  name: z.string().min(1),
  logo: text,
});

const scoreSchema = z.object({ home: int, away: int });
export type RawScore = z.infer<typeof scoreSchema>;

// --- /leagues ---------------------------------------------------------------

export const seasonSchema = z.object({
  year: id,
  start: z.string(),
  end: z.string(),
  current: z.boolean(),
  coverage: z
    .object({
      fixtures: z
        .object({
          events: flag,
          lineups: flag,
          statistics_fixtures: flag,
          statistics_players: flag,
        })
        .nullish(),
      standings: flag,
      injuries: flag,
    })
    .nullish(),
});

export const leagueItemSchema = z.object({
  league: z.object({ id, name: z.string().min(1), type: text, logo: text }),
  country: z.object({ name: text, code: text }).nullish(),
  seasons: z.array(z.unknown()).nullish(),
});

// --- /teams -----------------------------------------------------------------

export const teamItemSchema = z.object({
  team: z.object({
    id,
    name: z.string().min(1),
    code: text,
    country: text,
    founded: int,
    national: flag,
    logo: text,
  }),
  venue: z
    .object({ id: int, name: text, city: text, capacity: int })
    .nullish(),
});

// --- /fixtures ----------------------------------------------------------------

export const statisticsItemSchema = z.object({
  team: teamRefSchema,
  statistics: z.array(
    z.object({
      type: z.string(),
      value: z.union([z.number(), z.string(), z.null()]).optional(),
    }),
  ),
});

const lineupPlayerSchema = z.object({
  player: z.object({
    id: int,
    name: z.string().min(1),
    number: int,
    pos: text,
    grid: text,
  }),
});

export const lineupItemSchema = z.object({
  team: teamRefSchema,
  formation: text,
  coach: z.object({ id: int, name: text }).nullish(),
  startXI: z.array(lineupPlayerSchema).nullish(),
  substitutes: z.array(lineupPlayerSchema).nullish(),
});

export const fixtureItemSchema = z.object({
  fixture: z.object({
    id,
    referee: text,
    date: z.string(),
    timestamp: int,
    venue: z.object({ id: int, name: text, city: text }).nullish(),
    status: z.object({ short: z.string().min(1), long: text, elapsed: int }),
  }),
  league: z.object({ id, season: id, round: text }),
  teams: z.object({ home: teamRefSchema, away: teamRefSchema }),
  goals: scoreSchema.nullish(),
  score: z
    .object({
      halftime: scoreSchema.nullish(),
      fulltime: scoreSchema.nullish(),
      extratime: scoreSchema.nullish(),
      penalty: scoreSchema.nullish(),
    })
    .nullish(),
  // Only present on `/fixtures?id=` and `/fixtures?ids=` responses.
  statistics: z.array(z.unknown()).nullish(),
  lineups: z.array(z.unknown()).nullish(),
});
export type RawFixtureItem = z.infer<typeof fixtureItemSchema>;

// --- /standings -----------------------------------------------------------------

const standingRecordSchema = z.object({
  played: int,
  win: int,
  draw: int,
  lose: int,
  goals: z.object({ for: int, against: int }).nullish(),
});
export type RawStandingRecord = z.infer<typeof standingRecordSchema>;

export const standingRowSchema = z.object({
  rank: id,
  team: teamRefSchema,
  points: int,
  goalsDiff: int,
  group: text,
  form: text,
  description: text,
  all: standingRecordSchema,
  home: standingRecordSchema.nullish(),
  away: standingRecordSchema.nullish(),
  update: text,
});

export const standingsItemSchema = z.object({
  league: z.object({
    id,
    season: id,
    standings: z.array(z.array(z.unknown())),
  }),
});

// --- /injuries ------------------------------------------------------------------

export const injuryItemSchema = z.object({
  player: z.object({ id: int, name: z.string().min(1), type: text, reason: text }),
  team: teamRefSchema,
  fixture: z.object({ id: int, date: text, timestamp: int }).nullish(),
});
