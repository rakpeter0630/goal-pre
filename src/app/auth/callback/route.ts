import { NextResponse, type NextRequest } from 'next/server';
import { getWebEnv } from '@/config/env.web';
import { createSessionSupabaseClient } from '@/infrastructure/supabase/server-client';

/** Email confirmation / magic link landing: exchanges the one-time code for a session cookie. */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const env = getWebEnv();
  if (code && env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const supabase = await createSessionSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL('/', request.url));
  }
  return NextResponse.redirect(new URL('/login?error=confirmation', request.url));
}
