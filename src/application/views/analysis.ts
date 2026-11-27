/**
 * Validates the stored prediction explanation (predictions.analysis jsonb)
 * before the UI uses it. Anything malformed yields null ("explanation
 * unavailable") rather than partially rendered or guessed values.
 */
import { z } from 'zod';

const num = z.number();
const nullableNum = z.number().nullable();

const strengthSchema = z.object({
  attack: num,
  defence: num,
  homeAttack: num,
  homeDefence: num,
  awayAttack: num,
  awayDefence: num,
  rawAttack: nullableNum,
  rawDefence: nullableNum,
  matches: num,
  homeMatches: num,
  awayMatches: num,
  effectiveMatches: num,
});

const formSchema = z.object({
  matches: num,
  windowSize: num,
  sequence: z.string(),
  points: num,
  pointsPerGame: nullableNum,
  goalsForPerGame: nullableNum,
  goalsAgainstPerGame: nullableNum,
  xgForPerGame: nullableNum,
  xgAgainstPerGame: nullableNum,
  xgMatches: num,
  attackPerformanceRatio: nullableNum,
  defencePerformanceRatio: nullableNum,
  attackFactor: num,
  defenceFactor: num,
  sufficient: z.boolean(),
});

const teamSchema = z.object({ teamId: z.string(), strength: strengthSchema, form: formSchema });

export const analysisSchema = z.object({
  summary: z.array(z.string()),
  warnings: z.array(z.string()),
  factors: z.array(
    z.object({
      key: z.string(),
      side: z.enum(['home', 'away']),
      multiplier: num,
      logContribution: num,
      description: z.string(),
    }),
  ),
  league: z.object({
    matches: num,
    avgHomeGoals: num,
    avgAwayGoals: num,
    homeAdvantageRatio: num,
    xgCoverage: num,
  }),
  home: teamSchema,
  away: teamSchema,
});

export type AnalysisView = z.infer<typeof analysisSchema>;

export function parseAnalysis(raw: unknown): AnalysisView | null {
  const parsed = analysisSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
