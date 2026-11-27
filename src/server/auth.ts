import 'server-only';

import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getWebEnv } from '@/config/env.web';
import { createSessionSupabaseClient } from '@/infrastructure/supabase/server-client';

export interface SessionUser {
  readonly id: string;
  readonly email: string | null;
  readonly displayName: string | null;
  readonly role: 'user' | 'admin';
  /** True only for the local development stand-in user (fixture mode). */
  readonly development: boolean;
}

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const env = getWebEnv();
  if (env.GOALPREDICT_DATA_SOURCE === 'fixtures') {
    // Fixture mode has no Supabase: a clearly-labelled local admin so admin screens can be built.
    return { id: 'development', email: 'developer@localhost', displayName: 'Local developer', role: 'admin', development: true };
  }
  const supabase = await createSessionSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL as string, env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string);
  // getUser() validates the token with Supabase Auth (unlike getSession(), which trusts the cookie).
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;

  const { data: profile } = await supabase.from('profiles').select('display_name, role').eq('id', data.user.id).maybeSingle();
  return {
    id: data.user.id,
    email: data.user.email ?? null,
    displayName: profile?.display_name ?? null,
    role: profile?.role === 'admin' ? 'admin' : 'user',
    development: false,
  };
});

/** For admin layouts and server actions. RLS enforces the same rule in the database. */
export async function requireAdmin(nextPath = '/admin'): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  if (user.role !== 'admin') redirect('/?error=forbidden');
  return user;
}
