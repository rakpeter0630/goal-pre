import 'server-only';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';

export type ServiceSupabaseClient = SupabaseClient<Database>;

/**
 * Supabase client authenticated with the service-role key. It bypasses RLS.
 *
 * Use only from server-side jobs (cron routes, ingestion). The `server-only`
 * import makes the build fail if this module is ever pulled into client code.
 */
export function createServiceSupabaseClient(url: string, serviceRoleKey: string): ServiceSupabaseClient {
  return createClient<Database>(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { 'x-application-name': 'goalpredict-ingestion' } },
  });
}
