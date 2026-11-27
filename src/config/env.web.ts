import 'server-only';

import { z } from 'zod';

/**
 * Environment for rendering the website. Only the Supabase URL and anon key
 * (both public by design) are needed; no service-role key is read here.
 */
const schema = z
  .object({
    GOALPREDICT_DATA_SOURCE: z.enum(['supabase', 'fixtures']).default('supabase'),
    NEXT_PUBLIC_SUPABASE_URL: z.url().optional(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
    API_FOOTBALL_DAILY_LIMIT: z.coerce.number().int().positive().default(100),
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    VERCEL_ENV: z.enum(['production', 'preview', 'development']).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.GOALPREDICT_DATA_SOURCE === 'supabase' && (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
      ctx.addIssue({ code: 'custom', path: ['NEXT_PUBLIC_SUPABASE_URL'], message: 'Supabase URL and anon key are required (or set GOALPREDICT_DATA_SOURCE=fixtures for local development)' });
    }
    if (env.GOALPREDICT_DATA_SOURCE === 'fixtures' && (env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production')) {
      ctx.addIssue({ code: 'custom', path: ['GOALPREDICT_DATA_SOURCE'], message: 'development fixtures are not allowed in production' });
    }
  });

export type WebEnv = z.infer<typeof schema>;

export function getWebEnv(): WebEnv {
  const result = schema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Invalid web environment: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return result.data;
}
