-- =============================================================================
-- GoalPredict · 0010 · Job locks (one run per job at a time)
-- =============================================================================
-- Background jobs run from GitHub Actions and from the admin dashboard. A lease
-- lock stops two runs of the same job overlapping. It expires on its own,
-- so a crashed run (killed runner, timeout) never blocks later runs.
-- PostgREST requests are separate sessions, so advisory locks cannot span a
-- job; hence a table with an expiry.

create table public.job_locks (
  job_name      text primary key check (char_length(job_name) between 1 and 80),
  holder        text not null,
  acquired_at   timestamptz not null default now(),
  locked_until  timestamptz not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.job_locks enable row level security;

create trigger job_locks_set_updated_at
  before update on public.job_locks
  for each row execute function public.set_updated_at();

-- Returns true when the caller now holds the lock.
create or replace function public.acquire_job_lock(p_job_name text, p_holder text, p_ttl_seconds integer)
returns boolean
language sql
set search_path = ''
as $$
  with acquired as (
    insert into public.job_locks as l (job_name, holder, acquired_at, locked_until)
    values (p_job_name, p_holder, now(), now() + make_interval(secs => p_ttl_seconds))
    on conflict (job_name) do update
      set holder = excluded.holder,
          acquired_at = excluded.acquired_at,
          locked_until = excluded.locked_until
      where l.locked_until < now() or l.holder = excluded.holder
    returning 1
  )
  select exists (select 1 from acquired);
$$;

-- Releases the lock only if the caller still holds it.
create or replace function public.release_job_lock(p_job_name text, p_holder text)
returns void
language sql
set search_path = ''
as $$
  delete from public.job_locks where job_name = p_job_name and holder = p_holder;
$$;

revoke all on public.job_locks from anon, authenticated;
grant all on public.job_locks to service_role;
grant select on public.job_locks to authenticated;
create policy "Admins can read job locks" on public.job_locks for select to authenticated using ((select public.is_admin()));

revoke execute on function public.acquire_job_lock(text, text, integer) from public, anon, authenticated;
revoke execute on function public.release_job_lock(text, text) from public, anon, authenticated;
grant execute on function public.acquire_job_lock(text, text, integer) to service_role;
grant execute on function public.release_job_lock(text, text) to service_role;

-- Speeds up reconciliation: finished fixtures by kickoff.
create index if not exists fixtures_finished_kickoff_idx
  on public.fixtures (kickoff_at desc) where status = 'finished';
