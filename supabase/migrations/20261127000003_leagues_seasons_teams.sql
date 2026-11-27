-- =============================================================================
-- GoalPredict · 0003 · Reference data: leagues, seasons, teams
-- =============================================================================
-- Football data uses ON DELETE RESTRICT throughout so that deleting a league,
-- season or team can never silently cascade into historical fixtures and
-- predictions.

-- -----------------------------------------------------------------------------
-- leagues (competitions: domestic leagues, cups, UEFA competitions)
-- -----------------------------------------------------------------------------
create table public.leagues (
  id                    uuid primary key default gen_random_uuid(),
  slug                  text not null unique
                          check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name                  text not null check (char_length(name) between 1 and 120),
  short_name            text check (char_length(short_name) <= 40),
  type                  public.league_type not null,
  country_code          char(2) check (country_code ~ '^[A-Z]{2}$'),
  country_name          text,
  logo_url              text,
  tier                  smallint check (tier between 1 and 10),
  -- Cross-league strength multiplier used by the model for UCL/UEL matches.
  strength_coefficient  numeric(6, 4) not null default 1.0 check (strength_coefficient > 0),
  display_order         smallint not null default 100,
  is_active             boolean not null default true,
  external_provider     text,
  external_id           text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint leagues_external_pair_chk
    check ((external_provider is null) = (external_id is null)),
  constraint leagues_external_unique unique (external_provider, external_id)
);

comment on table public.leagues is 'Competitions supported by GoalPredict (EPL, La Liga, UCL, ...).';

create index leagues_active_order_idx on public.leagues (display_order, name) where is_active;

alter table public.leagues enable row level security;

create trigger leagues_set_updated_at
  before update on public.leagues
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- seasons
-- -----------------------------------------------------------------------------
create table public.seasons (
  id                 uuid primary key default gen_random_uuid(),
  league_id          uuid not null references public.leagues (id) on delete restrict,
  name               text not null check (char_length(name) between 1 and 20), -- '2026/27'
  start_date         date not null,
  end_date           date not null,
  is_current         boolean not null default false,
  external_provider  text,
  external_id        text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint seasons_dates_chk check (end_date >= start_date),
  constraint seasons_external_pair_chk
    check ((external_provider is null) = (external_id is null)),
  constraint seasons_league_name_unique unique (league_id, name),
  constraint seasons_external_unique unique (external_provider, external_id),
  -- Target for the composite FK on fixtures (keeps fixtures.league_id consistent).
  constraint seasons_id_league_unique unique (id, league_id)
);

create unique index seasons_one_current_per_league
  on public.seasons (league_id) where is_current;

alter table public.seasons enable row level security;

create trigger seasons_set_updated_at
  before update on public.seasons
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- teams
-- -----------------------------------------------------------------------------
create table public.teams (
  id                 uuid primary key default gen_random_uuid(),
  slug               text not null unique
                       check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name               text not null check (char_length(name) between 1 and 120),
  short_name         text check (char_length(short_name) <= 40),
  code               text check (code ~ '^[A-Z0-9]{2,4}$'),          -- 'MUN'
  country_code       char(2) check (country_code ~ '^[A-Z]{2}$'),
  founded            smallint check (founded between 1850 and 2100),
  venue_name         text,
  venue_city         text,
  logo_url           text,
  is_national_team   boolean not null default false,
  external_provider  text,
  external_id        text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint teams_external_pair_chk
    check ((external_provider is null) = (external_id is null)),
  constraint teams_external_unique unique (external_provider, external_id)
);

create index teams_name_lower_idx on public.teams (lower(name));

alter table public.teams enable row level security;

create trigger teams_set_updated_at
  before update on public.teams
  for each row execute function public.set_updated_at();
