import 'server-only';

import { z } from 'zod';

/**
 * Server-only environment. Importing this module from a client component
 * fails the build (`server-only`), so these values can never reach the browser.
 * None of these variables may use the NEXT_PUBLIC_ prefix, except the Supabase URL.
 */
const serverEnvSchema = z
  .object({
    FOOTBALL_DATA_PROVIDER: z.enum(['api-football', 'football-data', 'mock']).default('mock'),
    API_FOOTBALL_KEY: z.string().trim().min(1).optional(),
    FOOTBALL_DATA_ORG_KEY: z.string().trim().min(1).optional(),
    API_FOOTBALL_BASE_URL: z.url().default('https://v3.football.api-sports.io'),
    API_FOOTBALL_DAILY_LIMIT: z.coerce.number().int().positive().default(100),
    API_FOOTBALL_PER_MINUTE_LIMIT: z.coerce.number().int().positive().default(10),
    API_FOOTBALL_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().trim().min(1),
    // Only needed by the optional HTTP cron endpoint; GitHub Actions jobs do not use it.
    CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 characters').optional(),
    VERCEL_ENV: z.enum(['production', 'preview', 'development']).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.FOOTBALL_DATA_PROVIDER === 'api-football' && !env.API_FOOTBALL_KEY) {
      ctx.addIssue({ code: 'custom', path: ['API_FOOTBALL_KEY'], message: 'required when FOOTBALL_DATA_PROVIDER=api-football' });
    }
    if (env.FOOTBALL_DATA_PROVIDER === 'football-data' && !env.FOOTBALL_DATA_ORG_KEY) {
      ctx.addIssue({ code: 'custom', path: ['FOOTBALL_DATA_ORG_KEY'], message: 'required when FOOTBALL_DATA_PROVIDER=football-data' });
    }
    if (env.FOOTBALL_DATA_PROVIDER === 'mock' && env.VERCEL_ENV === 'production') {
      ctx.addIssue({ code: 'custom', path: ['FOOTBALL_DATA_PROVIDER'], message: 'the mock provider cannot be used in production' });
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | undefined;

export function parseServerEnv(source: Readonly<Record<string, string | undefined>>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    // Report variable names and rules only, never values.
    const problems = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new Error(`Invalid server environment: ${problems}`);
  }
  return result.data;
}

export function getServerEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
