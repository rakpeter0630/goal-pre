'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getWebEnv } from '@/config/env.web';
import { createSessionSupabaseClient } from '@/infrastructure/supabase/server-client';

export interface AuthFormState {
  readonly error: string | null;
  readonly message: string | null;
  readonly fieldErrors?: Readonly<Record<string, string>>;
}

const credentials = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(72),
});

const registration = credentials.extend({
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters').max(80),
});

/** Only allow same-site relative redirects after login. */
function safeNext(value: FormDataEntryValue | null): string {
  const next = typeof value === 'string' ? value : '/';
  return next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    out[key] ??= issue.message;
  }
  return out;
}

async function client() {
  const env = getWebEnv();
  if (env.GOALPREDICT_DATA_SOURCE === 'fixtures') return null;
  return createSessionSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL as string, env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string);
}

export async function signIn(_prev: AuthFormState, form: FormData): Promise<AuthFormState> {
  const parsed = credentials.safeParse({ email: form.get('email'), password: form.get('password') });
  if (!parsed.success) return { error: 'Please fix the highlighted fields.', message: null, fieldErrors: fieldErrors(parsed.error) };

  const supabase = await client();
  if (!supabase) return { error: 'Sign-in needs Supabase. It is unavailable with development fixtures.', message: null };

  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  // Same message for unknown email and wrong password (no account enumeration).
  if (error) return { error: 'Incorrect email or password.', message: null };
  redirect(safeNext(form.get('next')));
}

export async function signUp(_prev: AuthFormState, form: FormData): Promise<AuthFormState> {
  const parsed = registration.safeParse({ email: form.get('email'), password: form.get('password'), displayName: form.get('displayName') });
  if (!parsed.success) return { error: 'Please fix the highlighted fields.', message: null, fieldErrors: fieldErrors(parsed.error) };

  const supabase = await client();
  if (!supabase) return { error: 'Registration needs Supabase. It is unavailable with development fixtures.', message: null };

  const h = await headers();
  const origin = h.get('origin') ?? `https://${h.get('host') ?? 'localhost:3000'}`;
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { display_name: parsed.data.displayName }, emailRedirectTo: `${origin}/auth/callback` },
  });
  if (error) return { error: 'Could not create the account. Please try again.', message: null };
  if (data.session) redirect('/');
  return { error: null, message: 'Check your inbox to confirm your email address, then sign in.' };
}

export async function signOut(): Promise<void> {
  const supabase = await client();
  if (supabase) await supabase.auth.signOut();
  redirect('/');
}
