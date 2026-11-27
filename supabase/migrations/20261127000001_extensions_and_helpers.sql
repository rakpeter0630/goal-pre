-- =============================================================================
-- GoalPredict · 0001 · Enums and shared helper functions
-- =============================================================================
-- gen_random_uuid() is built into PostgreSQL 13+, so no extension is required.

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
create type public.app_role as enum ('user', 'admin');

create type public.league_type as enum (
  'domestic_league',
  'domestic_cup',
  'continental',
  'international'
);

create type public.fixture_status as enum (
  'scheduled',
  'live',
  'finished',
  'postponed',
  'suspended',
  'cancelled',
  'abandoned',
  'awarded'
);

create type public.match_outcome as enum ('home', 'draw', 'away');

create type public.form_scope as enum ('overall', 'home', 'away');

-- draft      -> being prepared; editable; never public
-- published  -> the current public prediction for a fixture (one per model)
-- superseded -> replaced by a newer published prediction; kept forever
-- void       -> withdrawn by an admin (with a reason); kept forever
create type public.prediction_status as enum ('draft', 'published', 'superseded', 'void');

create type public.sync_status as enum ('running', 'success', 'partial', 'failed');

create type public.sync_trigger as enum ('cron', 'admin', 'system');

-- -----------------------------------------------------------------------------
-- updated_at maintenance
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

comment on function public.set_updated_at() is
  'BEFORE UPDATE trigger: stamps updated_at with the current time.';
