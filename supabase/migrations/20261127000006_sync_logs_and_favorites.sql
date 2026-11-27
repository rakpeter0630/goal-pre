-- =============================================================================
-- GoalPredict · 0006 · API sync logs and user favourites
-- =============================================================================

-- -----------------------------------------------------------------------------
-- api_sync_logs (one row per provider sync job run)
-- -----------------------------------------------------------------------------
create table public.api_sync_logs (
  id                  uuid primary key default gen_random_uuid(),
  provider            text not null check (char_length(provider) between 1 and 40),
  job_name            text not null check (char_length(job_name) between 1 and 80),  -- 'sync-fixtures'
  status              public.sync_status not null default 'running',
  triggered_by        public.sync_trigger not null default 'cron',
  triggered_by_user   uuid references auth.users (id) on delete set null,
  league_id           uuid references public.leagues (id) on delete set null,
  season_id           uuid references public.seasons (id) on delete set null,
  started_at          timestamptz not null default now(),
  finished_at         timestamptz,
  duration_ms         integer check (duration_ms >= 0),
  request_count       integer not null default 0 check (request_count >= 0),
  records_fetched     integer not null default 0 check (records_fetched >= 0),
  records_inserted    integer not null default 0 check (records_inserted >= 0),
  records_updated     integer not null default 0 check (records_updated >= 0),
  records_failed      integer not null default 0 check (records_failed >= 0),
  quota_remaining     integer,
  error_message       text,
  error_details       jsonb,
  metadata            jsonb not null default '{}'::jsonb,   -- cursor for resumable backfills, params, ...
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint api_sync_logs_finished_chk check (finished_at is null or finished_at >= started_at),
  constraint api_sync_logs_terminal_chk check (status = 'running' or finished_at is not null),
  constraint api_sync_logs_failed_msg_chk check (status <> 'failed' or error_message is not null)
);

comment on table public.api_sync_logs is
  'Audit trail of external football API sync runs. Visible to administrators only.';

create index api_sync_logs_job_started_idx on public.api_sync_logs (provider, job_name, started_at desc);
create index api_sync_logs_started_idx on public.api_sync_logs (started_at desc);
create index api_sync_logs_failed_idx on public.api_sync_logs (started_at desc) where status = 'failed';
create index api_sync_logs_running_idx on public.api_sync_logs (job_name) where status = 'running';

alter table public.api_sync_logs enable row level security;

create trigger api_sync_logs_set_updated_at
  before update on public.api_sync_logs
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- user_favorites (a user follows a team or a league)
-- -----------------------------------------------------------------------------
create table public.user_favorites (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  team_id     uuid references public.teams (id) on delete cascade,
  league_id   uuid references public.leagues (id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint user_favorites_one_target_chk check (num_nonnulls(team_id, league_id) = 1)
);

create unique index user_favorites_user_team_unique
  on public.user_favorites (user_id, team_id) where team_id is not null;
create unique index user_favorites_user_league_unique
  on public.user_favorites (user_id, league_id) where league_id is not null;
create index user_favorites_team_idx on public.user_favorites (team_id) where team_id is not null;
create index user_favorites_league_idx on public.user_favorites (league_id) where league_id is not null;

alter table public.user_favorites enable row level security;

create trigger user_favorites_set_updated_at
  before update on public.user_favorites
  for each row execute function public.set_updated_at();
