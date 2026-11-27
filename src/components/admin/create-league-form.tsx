'use client';

import { useActionState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createLeagueAction, type ActionState } from '@/server/admin-actions';

export function CreateLeagueForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(createLeagueAction, { ok: null, message: null });
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <div className="space-y-1.5">
        <Label htmlFor="name">Name</Label>
        <Input id="name" name="name" required placeholder="Eredivisie" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="slug">Slug</Label>
        <Input id="slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="eredivisie" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="shortName">Short name</Label>
        <Input id="shortName" name="shortName" placeholder="Eredivisie" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="type">Type</Label>
        <select id="type" name="type" className="h-10 w-full rounded-lg border border-input bg-background/60 px-3 text-sm" defaultValue="domestic_league">
          <option value="domestic_league">Domestic league</option>
          <option value="domestic_cup">Domestic cup</option>
          <option value="continental">Continental (UEFA)</option>
          <option value="international">International</option>
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="countryName">Country</Label>
        <Input id="countryName" name="countryName" placeholder="Netherlands" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="externalId">football-data.org competition code</Label>
        <Input id="externalId" name="externalId" autoCapitalize="characters" placeholder="DED" />
      </div>
      <div className="sm:col-span-2 lg:col-span-3">
        <Button type="submit" disabled={pending}>{pending ? 'Creating…' : 'Create league'}</Button>
        <div aria-live="polite">{state.message ? <Alert tone={state.ok ? 'success' : 'error'} className="mt-3">{state.message}</Alert> : null}</div>
      </div>
    </form>
  );
}
