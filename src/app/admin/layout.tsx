import type { Metadata } from 'next';
import { Shield } from 'lucide-react';
import { AdminNav } from '@/components/admin/admin-nav';
import { Alert } from '@/components/ui/alert';
import { requireAdmin } from '@/server/auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: { default: 'Admin', template: '%s · Admin · GoalPredict' }, robots: { index: false, follow: false } };

/** Every admin page goes through this check. Server actions repeat it, and RLS enforces it in the database. */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  return (
    <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <aside className="space-y-4">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Shield className="size-4 text-primary" aria-hidden /> Administration
        </p>
        <AdminNav />
        <p className="hidden text-xs text-muted-foreground lg:block">Signed in as {user.displayName ?? user.email}</p>
      </aside>
      <div className="min-w-0 space-y-6">
        {user.development ? (
          <Alert tone="warning" title="Development fixtures">
            You are browsing as a local stand-in admin. Overview and performance use the simulated dataset; managing data and running jobs require Supabase.
          </Alert>
        ) : null}
        {children}
      </div>
    </div>
  );
}
