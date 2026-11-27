import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/auth/auth-form';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { param, type SearchParams } from '@/lib/search-params';
import { getSessionUser } from '@/server/auth';
import { isFixtureMode } from '@/server/data';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = param(params, 'next');
  const user = await getSessionUser();
  if (user && !user.development) redirect(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
  return (
    <div className="mx-auto max-w-md">
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Sign in</CardTitle>
          <CardDescription>Access your account and, for administrators, the admin dashboard.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {param(params, 'error') === 'confirmation' ? <Alert tone="error">That confirmation link is invalid or has expired.</Alert> : null}
          {isFixtureMode() ? <Alert tone="warning">Development fixtures are active: authentication needs a Supabase project, and you are browsing as a local admin.</Alert> : null}
          <AuthForm mode="login" next={next} />
        </CardContent>
      </Card>
    </div>
  );
}
