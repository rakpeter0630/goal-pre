import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth/auth-form';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { isFixtureMode } from '@/server/data';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Create account' };

export default function RegisterPage() {
  return (
    <div className="mx-auto max-w-md">
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Create an account</CardTitle>
          <CardDescription>New accounts are regular users. Administrator access is granted separately.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isFixtureMode() ? <Alert tone="warning">Registration needs a Supabase project and is unavailable with development fixtures.</Alert> : null}
          <AuthForm mode="register" />
        </CardContent>
      </Card>
    </div>
  );
}
