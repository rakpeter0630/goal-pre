'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { isJobName } from '@/application/jobs/job-runner';
import { getServerEnv } from '@/config/env.server';
import { getWebEnv } from '@/config/env.web';
import { SupabaseAdminRepository } from '@/infrastructure/supabase/admin-repository';
import { createSessionSupabaseClient } from '@/infrastructure/supabase/server-client';
import { requireAdmin } from './auth';
import { createJobRunner } from './football/container';

/*
 * Every exported function here is a POST endpoint that anyone could call, so
 * each one re-checks admin rights itself (requireAdmin). Writes then go through
 * the admin's session, where RLS checks is_admin() again. Only background jobs
 * use the service role, and only after the admin check.
 */

export interface ActionState {
  readonly ok: boolean | null;
  readonly message: string | null;
}

const FIXTURE_MODE_MESSAGE = 'Unavailable with development fixtures: connect a Supabase project to run admin operations.';

async function adminRepository(): Promise<SupabaseAdminRepository | null> {
  const env = getWebEnv();
  if (env.GOALPREDICT_DATA_SOURCE === 'fixtures') return null;
  return new SupabaseAdminRepository(await createSessionSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL as string, env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string));
}

const failure = (error: unknown): ActionState => ({ ok: false, message: error instanceof Error ? error.message : 'Unexpected error' });

export async function runJobAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireAdmin();
  const job = form.get('job');
  if (!isJobName(job)) return { ok: false, message: 'Unknown job' };
  if (user.development || getWebEnv().GOALPREDICT_DATA_SOURCE === 'fixtures') return { ok: false, message: FIXTURE_MODE_MESSAGE };

  let env;
  try {
    env = getServerEnv();
  } catch {
    return {
      ok: false,
      message:
        'Running jobs from the dashboard needs SUPABASE_SERVICE_ROLE_KEY, FOOTBALL_DATA_ORG_KEY and FOOTBALL_DATA_PROVIDER=football-data in the Vercel project. ' +
        'Scheduled jobs run in GitHub Actions regardless (Actions → Scheduled sync → Run workflow).',
    };
  }

  try {
    const outcome = await createJobRunner(env, `admin:${user.id}`).run(job, { triggeredBy: 'admin', triggeredByUserId: user.id });
    revalidatePath('/admin', 'layout');
    if (outcome.status === 'locked') return { ok: false, message: `${job} is already running. Try again when it finishes.` };
    const r = outcome.report;
    return {
      ok: r.status !== 'failed',
      message: `${job}: ${r.status}. ${r.recordsInserted} inserted, ${r.recordsUpdated} updated, ${r.recordsFailed} failed, ${r.requestCount} API request(s).${r.errorMessage ? ` ${r.errorMessage}` : ''}`,
    };
  } catch (error) {
    return failure(error);
  }
}

const leagueUpdate = z.object({
  id: z.uuid(),
  isActive: z.literal('on').optional(),
  autoPublish: z.literal('on').optional(),
  displayOrder: z.coerce.number().int().min(0).max(1000),
});

export async function updateLeagueAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin('/admin/leagues');
  const parsed = leagueUpdate.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: 'Invalid league settings' };
  const repo = await adminRepository();
  if (!repo) return { ok: false, message: FIXTURE_MODE_MESSAGE };
  try {
    await repo.updateLeague(parsed.data.id, {
      is_active: parsed.data.isActive === 'on',
      auto_publish_fixtures: parsed.data.autoPublish === 'on',
      display_order: parsed.data.displayOrder,
    });
    revalidatePath('/admin/leagues');
    return { ok: true, message: 'League saved' };
  } catch (error) {
    return failure(error);
  }
}

const leagueCreate = z.object({
  slug: z.string().trim().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Slug: lowercase letters, digits and dashes'),
  name: z.string().trim().min(1).max(120),
  shortName: z.string().trim().max(40).optional(),
  type: z.enum(['domestic_league', 'domestic_cup', 'continental', 'international']),
  countryName: z.string().trim().max(80).optional(),
  externalId: z.string().trim().regex(/^[A-Z0-9]{2,6}$/, 'Use the football-data.org competition code, e.g. DED').optional().or(z.literal('')),
});

export async function createLeagueAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin('/admin/leagues');
  const parsed = leagueCreate.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: parsed.error.issues.map((i) => i.message).join('; ') };
  const repo = await adminRepository();
  if (!repo) return { ok: false, message: FIXTURE_MODE_MESSAGE };
  try {
    await repo.createLeague({
      slug: parsed.data.slug,
      name: parsed.data.name,
      short_name: parsed.data.shortName || null,
      type: parsed.data.type,
      country_name: parsed.data.countryName || null,
      external_id: parsed.data.externalId || null,
    });
    revalidatePath('/admin/leagues');
    return { ok: true, message: 'League created (inactive). Activate it, then run sync-leagues to load its seasons.' };
  } catch (error) {
    return failure(error);
  }
}

const seasonSelect = z.object({ leagueId: z.uuid(), seasonId: z.uuid() });

export async function setCurrentSeasonAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin('/admin/leagues');
  const parsed = seasonSelect.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: 'Invalid season' };
  const repo = await adminRepository();
  if (!repo) return { ok: false, message: FIXTURE_MODE_MESSAGE };
  try {
    await repo.setCurrentSeason(parsed.data.leagueId, parsed.data.seasonId);
    revalidatePath('/admin/leagues');
    return { ok: true, message: 'Current season updated' };
  } catch (error) {
    return failure(error);
  }
}

const fixturePublish = z.object({ id: z.uuid(), publish: z.enum(['true', 'false']) });

export async function setFixturePublishedAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin('/admin/fixtures');
  const parsed = fixturePublish.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: 'Invalid fixture' };
  const repo = await adminRepository();
  if (!repo) return { ok: false, message: FIXTURE_MODE_MESSAGE };
  try {
    await repo.setFixturePublished(parsed.data.id, parsed.data.publish === 'true');
    revalidatePath('/admin/fixtures');
    return { ok: true, message: parsed.data.publish === 'true' ? 'Fixture published' : 'Fixture hidden from the public site' };
  } catch (error) {
    return failure(error);
  }
}
