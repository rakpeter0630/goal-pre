-- =============================================================================
-- GoalPredict · 0008 · Provider response cache, request quota, sync helpers
-- =============================================================================
-- Shared state for serverless sync jobs: a response cache and an atomic
-- request counter, so every Vercel instance respects the same daily limit.
-- Both tables are written by server code using the service-role key only.

-- -----------------------------------------------------------------------------
-- api_cache
-- -----------------------------------------------------------------------------
create table public.api_cache (
  cache_key   text primary key check (char_length(cache_key) <= 500),
  provider    text not null,
  payload     jsonb not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.api_cache is
  'Cached external API responses (no secrets). Server-side only.';

create index api_cache_expires_idx on public.api_cache (expires_at);

alter table public.api_cache enable row level security;

create trigger api_cache_set_updated_at
  before update on public.api_cache
  for each row execute function public.set_updated_at();

create or replace function public.purge_expired_api_cache()
returns integer
language sql
set search_path = ''
as $$
  with deleted as (
    delete from public.api_cache where expires_at < now() returning 1
  )
  select count(*)::integer from deleted;
$$;

-- -----------------------------------------------------------------------------
-- api_request_usage + consume_api_request()
-- -----------------------------------------------------------------------------
create table public.api_request_usage (
  provider       text not null,
  window_kind    text not null check (window_kind in ('day', 'minute')),
  window_start   timestamptz not null,
  request_count  integer not null default 0 check (request_count >= 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  primary key (provider, window_kind, window_start)
);

comment on table public.api_request_usage is
  'Requests made per provider per UTC day / minute. Enforces the provider plan limits.';

alter table public.api_request_usage enable row level security;

create trigger api_request_usage_set_updated_at
  before update on public.api_request_usage
  for each row execute function public.set_updated_at();

-- Atomically reserves one request if both the daily and the per-minute window
-- have room. Serialised per provider with a transaction-scoped advisory lock.
create or replace function public.consume_api_request(
  p_provider      text,
  p_daily_limit   integer,
  p_minute_limit  integer
)
returns table (
  allowed              boolean,
  reason               text,
  used_today           integer,
  retry_after_seconds  integer
)
language plpgsql
set search_path = ''
as $$
declare
  v_now          timestamptz := now();
  v_day_start    timestamptz := date_trunc('day', v_now, 'UTC');
  v_minute_start timestamptz := date_trunc('minute', v_now);
  v_day_count    integer;
  v_minute_count integer;
begin
  perform pg_advisory_xact_lock(hashtext('api_request_usage:' || p_provider));

  select coalesce(max(request_count) filter (where window_kind = 'day' and window_start = v_day_start), 0),
         coalesce(max(request_count) filter (where window_kind = 'minute' and window_start = v_minute_start), 0)
    into v_day_count, v_minute_count
  from public.api_request_usage
  where provider = p_provider
    and window_start in (v_day_start, v_minute_start);

  if v_day_count >= p_daily_limit then
    return query select false, 'daily_limit'::text, v_day_count,
      ceil(extract(epoch from (v_day_start + interval '1 day' - v_now)))::integer;
    return;
  end if;

  if v_minute_count >= p_minute_limit then
    return query select false, 'minute_limit'::text, v_day_count,
      greatest(1, ceil(extract(epoch from (v_minute_start + interval '1 minute' - v_now))))::integer;
    return;
  end if;

  insert into public.api_request_usage as u (provider, window_kind, window_start, request_count)
  values (p_provider, 'day', v_day_start, 1), (p_provider, 'minute', v_minute_start, 1)
  on conflict (provider, window_kind, window_start)
  do update set request_count = u.request_count + 1;

  -- Minute windows are only needed briefly.
  delete from public.api_request_usage
  where provider = p_provider and window_kind = 'minute' and window_start < v_minute_start - interval '10 minutes';

  return query select true, null::text, v_day_count + 1, 0;
end;
$$;

-- Raises today's counter to match the provider's own "remaining" figure.
-- Never lowers it.
create or replace function public.record_provider_quota(
  p_provider     text,
  p_daily_limit  integer,
  p_remaining    integer
)
returns void
language sql
set search_path = ''
as $$
  insert into public.api_request_usage as u (provider, window_kind, window_start, request_count)
  values (p_provider, 'day', date_trunc('day', now(), 'UTC'), greatest(0, p_daily_limit - p_remaining))
  on conflict (provider, window_kind, window_start)
  do update set request_count = greatest(u.request_count, excluded.request_count);
$$;

-- -----------------------------------------------------------------------------
-- Sync bookkeeping on football tables
-- -----------------------------------------------------------------------------
alter table public.fixtures
  add column details_synced_at timestamptz;

comment on column public.fixtures.details_synced_at is
  'When statistics/lineups were last fetched. NULL for a finished fixture means "not fetched yet".';

create index fixtures_details_pending_idx
  on public.fixtures (kickoff_at)
  where status = 'finished' and details_synced_at is null;

alter table public.leagues
  add column auto_publish_fixtures boolean not null default true;

comment on column public.leagues.auto_publish_fixtures is
  'New fixtures synced for this league are published immediately. Admins can still unpublish individual fixtures.';

-- Applies only to INSERTs made by the sync jobs (service role). Two consequences:
--   * a later sync (an upsert that never names is_published) cannot re-publish a
--     fixture an admin has hidden;
--   * fixtures an admin creates through the app keep the is_published they chose.
create or replace function public.fixtures_apply_auto_publish()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'service_role' and not new.is_published then
    select l.auto_publish_fixtures into new.is_published
    from public.leagues l
    where l.id = new.league_id;
    new.is_published := coalesce(new.is_published, false);
  end if;
  return new;
end;
$$;

-- Trigger names fire alphabetically: this runs before fixtures_set_published_at.
create trigger fixtures_apply_auto_publish
  before insert on public.fixtures
  for each row execute function public.fixtures_apply_auto_publish();

-- -----------------------------------------------------------------------------
-- Privileges: service role only (admins may read usage for the dashboard)
-- -----------------------------------------------------------------------------
revoke all on public.api_cache, public.api_request_usage from anon, authenticated;
grant all on public.api_cache, public.api_request_usage to service_role;
grant select on public.api_request_usage to authenticated;

create policy "Admins can read API request usage"
  on public.api_request_usage for select
  to authenticated
  using ((select public.is_admin()));

revoke execute on function public.consume_api_request(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.record_provider_quota(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.purge_expired_api_cache() from public, anon, authenticated;
grant execute on function public.consume_api_request(text, integer, integer) to service_role;
grant execute on function public.record_provider_quota(text, integer, integer) to service_role;
grant execute on function public.purge_expired_api_cache() to service_role;
