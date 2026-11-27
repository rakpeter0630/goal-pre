import 'server-only';

import { cache } from 'react';
import type { AdminReadTables, ReadTables } from '@/application/ports/read-tables';
import { getWebEnv } from '@/config/env.web';
import { SupabaseReadTables } from '@/infrastructure/supabase/read-tables';
import { createSessionSupabaseClient } from '@/infrastructure/supabase/server-client';

type Tables = ReadTables & AdminReadTables;

/**
 * Data source for the current request, memoised per request.
 * Production always uses Supabase with the visitor's session (RLS applies).
 */
export const getTables = cache(async (): Promise<Tables> => {
  const env = getWebEnv();
  if (env.GOALPREDICT_DATA_SOURCE === 'fixtures') {
    const { getFixtureTables } = await import('@/dev-fixtures/fixture-tables');
    return getFixtureTables();
  }
  return new SupabaseReadTables(await createSessionSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL as string, env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string));
});

export function isFixtureMode(): boolean {
  return getWebEnv().GOALPREDICT_DATA_SOURCE === 'fixtures';
}

/** Request time, shared by everything rendered in one request. */
export const getNow = cache(() => new Date());
