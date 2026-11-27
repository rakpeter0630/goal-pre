'use client';

import { Loader2, Play } from 'lucide-react';
import { useActionState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { ActionState } from '@/server/admin-actions';
import { runJobAction, setCurrentSeasonAction, setFixturePublishedAction, updateLeagueAction } from '@/server/admin-actions';

const IDLE: ActionState = { ok: null, message: null };

function Feedback({ state }: { state: ActionState }) {
  if (!state.message) return null;
  return (
    <Alert tone={state.ok ? 'success' : 'error'} className="mt-2">
      {state.message}
    </Alert>
  );
}

export function JobButton({ job, label, description }: { job: string; label: string; description: string }) {
  const [state, action, pending] = useActionState(runJobAction, IDLE);
  return (
    <form action={action} className="rounded-xl border border-border bg-card p-4">
      <input type="hidden" name="job" value={job} />
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <Button type="submit" size="sm" variant="secondary" disabled={pending} aria-busy={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Play aria-hidden />}
          {pending ? 'Running…' : 'Run'}
        </Button>
      </div>
      <div aria-live="polite">
        <Feedback state={state} />
      </div>
    </form>
  );
}

export function LeagueSettingsForm({ id, isActive, autoPublish, displayOrder, name }: { id: string; isActive: boolean; autoPublish: boolean; displayOrder: number; name: string }) {
  const [state, action, pending] = useActionState(updateLeagueAction, IDLE);
  return (
    <form action={action} className="flex flex-wrap items-center gap-4 text-sm">
      <input type="hidden" name="id" value={id} />
      <label className="inline-flex items-center gap-2">
        <input type="checkbox" name="isActive" defaultChecked={isActive} className="size-4 accent-[var(--color-primary)]" /> Active
      </label>
      <label className="inline-flex items-center gap-2">
        <input type="checkbox" name="autoPublish" defaultChecked={autoPublish} className="size-4 accent-[var(--color-primary)]" /> Auto-publish fixtures
      </label>
      <label className="inline-flex items-center gap-2">
        Order
        <input type="number" name="displayOrder" min={0} max={1000} defaultValue={displayOrder} className="h-8 w-20 rounded-md border border-input bg-background/60 px-2" aria-label={`Display order for ${name}`} />
      </label>
      <Button type="submit" size="sm" disabled={pending}>{pending ? 'Saving…' : 'Save'}</Button>
      <span aria-live="polite" className={state.ok ? 'text-green-300' : 'text-red-300'}>{state.message}</span>
    </form>
  );
}

export function SetCurrentSeasonButton({ leagueId, seasonId }: { leagueId: string; seasonId: string }) {
  const [state, action, pending] = useActionState(setCurrentSeasonAction, IDLE);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="leagueId" value={leagueId} />
      <input type="hidden" name="seasonId" value={seasonId} />
      <Button type="submit" size="sm" variant="ghost" disabled={pending}>Make current</Button>
      {state.ok === false ? <span className="ml-2 text-xs text-red-300">{state.message}</span> : null}
    </form>
  );
}

export function PublishToggle({ id, isPublished }: { id: string; isPublished: boolean }) {
  const [state, action, pending] = useActionState(setFixturePublishedAction, IDLE);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="publish" value={isPublished ? 'false' : 'true'} />
      <Button type="submit" size="sm" variant={isPublished ? 'ghost' : 'outline'} disabled={pending} title={state.message ?? undefined}>
        {isPublished ? 'Hide' : 'Publish'}
      </Button>
    </form>
  );
}
