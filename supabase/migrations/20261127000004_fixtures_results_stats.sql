-- =============================================================================
-- GoalPredict · 0004 · Fixtures, match results, team match stats, team form
-- =============================================================================

-- -----------------------------------------------------------------------------
-- fixtures
-- -----------------------------------------------------------------------------
create table public.fixtures (
  id                 uuid primary key default gen_random_uuid(),
  league_id          uuid not null references public.leagues (id) on delete restrict,
  season_id          uuid not null,
  home_team_id       uuid not null references public.teams (id) on delete restrict,
  away_team_id       uuid not null references public.teams (id) on delete restrict,
  kickoff_at         timestamptz not null,
  status             public.fixture_status not null default 'scheduled',
  round              text check (char_length(round) <= 60),           -- 'Regular Season - 14', 'Quarter-finals'
  matchday           smallint check (matchday > 0),
  venue_name         text,
  venue_city         text,
  is_neutral_venue   boolean not null default false,
  referee            text,
  is_published       boolean not null default false,
  published_at       timestamptz,
  -- Every fixture has a provider identity. Manually created fixtures get
  -- provider 'manual' and a generated id so the uniqueness rule still holds.
  external_provider  text not null default 'manual',
  external_id        text not null default gen_random_uuid()::text,
  last_synced_at     timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint fixtures_distinct_teams_chk check (home_team_id <> away_team_id),
  -- Requirement: never store the same provider fixture twice.
  constraint fixtures_external_unique unique (external_provider, external_id),
  -- The season must belong to the same league.
  constraint fixtures_season_league_fk
    foreign key (season_id, league_id)
    references public.seasons (id, league_id)
    on delete restrict
);

comment on column public.fixtures.is_published is
  'Only published fixtures (and their results/stats/predictions) are visible to the public.';

create index fixtures_kickoff_idx          on public.fixtures (kickoff_at);
create index fixtures_league_kickoff_idx   on public.fixtures (league_id, kickoff_at);
create index fixtures_season_kickoff_idx   on public.fixtures (season_id, kickoff_at);
create index fixtures_home_team_idx        on public.fixtures (home_team_id, kickoff_at desc);
create index fixtures_away_team_idx        on public.fixtures (away_team_id, kickoff_at desc);
create index fixtures_published_kickoff_idx
  on public.fixtures (kickoff_at) where is_published;
create index fixtures_upcoming_idx
  on public.fixtures (kickoff_at) where status = 'scheduled';

alter table public.fixtures enable row level security;

create trigger fixtures_set_updated_at
  before update on public.fixtures
  for each row execute function public.set_updated_at();

create or replace function public.fixtures_set_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.is_published and (tg_op = 'INSERT' or not old.is_published) then
    new.published_at := coalesce(new.published_at, now());
  elsif not new.is_published then
    new.published_at := null;
  end if;
  return new;
end;
$$;

create trigger fixtures_set_published_at
  before insert or update of is_published on public.fixtures
  for each row execute function public.fixtures_set_published_at();

-- -----------------------------------------------------------------------------
-- match_results (1:1 with fixtures, created once a match has a score)
-- -----------------------------------------------------------------------------
-- home_goals / away_goals are the score after regulation time (90' + stoppage),
-- which is what 1X2 and exact-score predictions are evaluated against.
-- Extra time and penalties are stored separately.
create table public.match_results (
  id               uuid primary key default gen_random_uuid(),
  fixture_id       uuid not null unique references public.fixtures (id) on delete cascade,
  home_goals       smallint not null check (home_goals between 0 and 50),
  away_goals       smallint not null check (away_goals between 0 and 50),
  home_goals_ht    smallint check (home_goals_ht >= 0),
  away_goals_ht    smallint check (away_goals_ht >= 0),
  home_goals_et    smallint check (home_goals_et >= 0),   -- cumulative score after extra time
  away_goals_et    smallint check (away_goals_et >= 0),
  home_penalties   smallint check (home_penalties >= 0),
  away_penalties   smallint check (away_penalties >= 0),
  outcome          public.match_outcome generated always as (
                     case
                       when home_goals > away_goals then 'home'::public.match_outcome
                       when home_goals < away_goals then 'away'::public.match_outcome
                       else 'draw'::public.match_outcome
                     end
                   ) stored,
  is_final         boolean not null default true,         -- false while live / provisional
  source           text not null default 'manual',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint match_results_ht_chk check (
    (home_goals_ht is null or home_goals_ht <= home_goals)
    and (away_goals_ht is null or away_goals_ht <= away_goals)
  ),
  constraint match_results_et_chk check (
    (home_goals_et is null) = (away_goals_et is null)
    and (home_goals_et is null or (home_goals_et >= home_goals and away_goals_et >= away_goals))
  ),
  constraint match_results_pens_chk check ((home_penalties is null) = (away_penalties is null))
);

alter table public.match_results enable row level security;

create trigger match_results_set_updated_at
  before update on public.match_results
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- team_match_stats (two rows per fixture: home and away)
-- -----------------------------------------------------------------------------
create table public.team_match_stats (
  id                 uuid primary key default gen_random_uuid(),
  fixture_id         uuid not null references public.fixtures (id) on delete cascade,
  team_id            uuid not null references public.teams (id) on delete restrict,
  is_home            boolean not null,
  goals              smallint check (goals >= 0),
  expected_goals     numeric(5, 2) check (expected_goals >= 0),
  shots              smallint check (shots >= 0),
  shots_on_target    smallint check (shots_on_target >= 0),
  possession_pct     numeric(5, 2) check (possession_pct between 0 and 100),
  passes             smallint check (passes >= 0),
  pass_accuracy_pct  numeric(5, 2) check (pass_accuracy_pct between 0 and 100),
  corners            smallint check (corners >= 0),
  fouls              smallint check (fouls >= 0),
  offsides           smallint check (offsides >= 0),
  yellow_cards       smallint check (yellow_cards >= 0),
  red_cards          smallint check (red_cards >= 0),
  saves              smallint check (saves >= 0),
  source             text not null default 'manual',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint team_match_stats_shots_chk
    check (shots_on_target is null or shots is null or shots_on_target <= shots),
  constraint team_match_stats_fixture_team_unique unique (fixture_id, team_id),
  constraint team_match_stats_fixture_side_unique unique (fixture_id, is_home)
);

create index team_match_stats_team_idx on public.team_match_stats (team_id);

alter table public.team_match_stats enable row level security;

create trigger team_match_stats_set_updated_at
  before update on public.team_match_stats
  for each row execute function public.set_updated_at();

-- The team must actually play in the fixture, on the stated side.
create or replace function public.team_match_stats_validate_team()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_home uuid;
  v_away uuid;
begin
  select home_team_id, away_team_id into v_home, v_away
  from public.fixtures
  where id = new.fixture_id;

  if (new.is_home and new.team_id is distinct from v_home)
     or (not new.is_home and new.team_id is distinct from v_away) then
    raise exception 'team % is not the % side of fixture %',
      new.team_id, case when new.is_home then 'home' else 'away' end, new.fixture_id
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger team_match_stats_validate_team
  before insert or update of fixture_id, team_id, is_home on public.team_match_stats
  for each row execute function public.team_match_stats_validate_team();

-- -----------------------------------------------------------------------------
-- team_form (dated snapshots of recent form and model strengths)
-- -----------------------------------------------------------------------------
-- One row per team / season / scope / window size / point in time, so the
-- exact form a prediction was based on can always be reconstructed.
create table public.team_form (
  id                 uuid primary key default gen_random_uuid(),
  team_id            uuid not null references public.teams (id) on delete restrict,
  season_id          uuid not null references public.seasons (id) on delete restrict,
  scope              public.form_scope not null default 'overall',
  window_size        smallint not null check (window_size between 1 and 60),
  as_of              timestamptz not null,
  last_fixture_id    uuid references public.fixtures (id) on delete set null,
  matches_played     smallint not null check (matches_played >= 0),
  wins               smallint not null check (wins >= 0),
  draws              smallint not null check (draws >= 0),
  losses             smallint not null check (losses >= 0),
  goals_for          smallint not null check (goals_for >= 0),
  goals_against      smallint not null check (goals_against >= 0),
  expected_goals_for      numeric(6, 2) check (expected_goals_for >= 0),
  expected_goals_against  numeric(6, 2) check (expected_goals_against >= 0),
  points             smallint generated always as (wins * 3 + draws) stored,
  form_string        text check (form_string ~ '^[WDL]{0,60}$'),        -- most recent first
  attack_strength    numeric(6, 4) check (attack_strength > 0),
  defence_strength   numeric(6, 4) check (defence_strength > 0),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint team_form_counts_chk check (wins + draws + losses = matches_played),
  constraint team_form_window_chk check (matches_played <= window_size),
  constraint team_form_snapshot_unique unique (team_id, season_id, scope, window_size, as_of)
);

create index team_form_latest_idx
  on public.team_form (team_id, season_id, scope, as_of desc);

alter table public.team_form enable row level security;

create trigger team_form_set_updated_at
  before update on public.team_form
  for each row execute function public.set_updated_at();
