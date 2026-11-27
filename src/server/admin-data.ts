import 'server-only';

import { getWebEnv } from '@/config/env.web';
import { SupabaseAdminRepository } from '@/infrastructure/supabase/admin-repository';
import { createSessionSupabaseClient } from '@/infrastructure/supabase/server-client';
import { requireAdmin } from './auth';

/** Admin repository for the signed-in admin (null with development fixtures). Always checks admin first. */
export async function getAdminRepository(): Promise<SupabaseAdminRepository | null> {
  await requireAdmin();
  const env = getWebEnv();
  if (env.GOALPREDICT_DATA_SOURCE === 'fixtures') return null;
  return new SupabaseAdminRepository(await createSessionSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL as string, env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string));
}
