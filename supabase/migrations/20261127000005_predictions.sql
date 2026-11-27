-- =============================================================================
-- GoalPredict · 0005 · Predictions, scoreline probabilities, evaluations
-- =============================================================================
-- Permanence rules (enforced by triggers, so they hold even for service_role):
--   * A prediction is inserted as 'draft'. Drafts are freely editable/deletable.
--   * Publishing freezes every model output column. Afterwards only lifecycle
--     columns (status, superseded_*, voided_reason) may change, along the path
--     draft -> published -> superseded -> void.
--   * Non-draft predictions can never be deleted.
--   * Fixtures with predictions cannot be deleted (ON DELETE RESTRICT).
--   * A prediction can only be published before its fixture kicks off.

-- -----------------------------------------------------------------------------
-- predictions
-- -----------------------------------------------------------------------------
create table public.predictions (
  id                       uuid primary key default gen_random_uuid(),
  fixture_id               uuid not null references public.fixtures (id) on delete restrict,
  model_name               text not null default 'dixon-coles-poisson'
                             check (model_name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  model_version            text not null check (char_length(model_version) between 1 and 40),
  status                   public.prediction_status not null default 'draft',

  -- Model outputs (frozen once published)
  expected_goals_home      numeric(5, 3) not null check (expected_goals_home between 0 and 15),
  expected_goals_away      numeric(5, 3) not null check (expected_goals_away between 0 and 15),
  prob_home_win            numeric(7, 6) not null check (prob_home_win between 0 and 1),
  prob_draw                numeric(7, 6) not null check (prob_draw between 0 and 1),
  prob_away_win            numeric(7, 6) not null check (prob_away_win between 0 and 1),
  most_likely_home_goals   smallint not null check (most_likely_home_goals between 0 and 20),
  most_likely_away_goals   smallint not null check (most_likely_away_goals between 0 and 20),
  prob_over_2_5            numeric(7, 6) check (prob_over_2_5 between 0 and 1),
  prob_btts                numeric(7, 6) check (prob_btts between 0 and 1),
  markets                  jsonb not null default '{}'::jsonb,   -- other O/U lines, double chance, ...
  confidence               numeric(4, 3) check (confidence between 0 and 1),
  analysis                 jsonb not null default '{}'::jsonb,   -- structured match-analysis facts
  model_inputs             jsonb not null default '{}'::jsonb,   -- ratings & parameters used (reproducibility)
  generated_at             timestamptz not null default now(),
  created_by               uuid references auth.users (id) on delete set null,

  -- Lifecycle (the only columns that may change after publishing)
  published_at             timestamptz,
  superseded_at            timestamptz,
  superseded_by            uuid references public.predictions (id) on delete restrict,
  voided_reason            text check (char_length(voided_reason) <= 500),

  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  constraint predictions_1x2_sum_chk
    check (abs(prob_home_win + prob_draw + prob_away_win - 1) < 0.0001),
  constraint predictions_markets_object_chk check (jsonb_typeof(markets) = 'object'),
  constraint predictions_analysis_object_chk check (jsonb_typeof(analysis) = 'object'),
  constraint predictions_inputs_object_chk check (jsonb_typeof(model_inputs) = 'object'),
  constraint predictions_void_reason_chk check (status <> 'void' or voided_reason is not null),
  constraint predictions_published_at_chk check (status = 'draft' or published_at is not null or status = 'void'),
  constraint predictions_not_self_superseded_chk check (superseded_by is distinct from id),
  -- Target for the composite FK on prediction_results.
  constraint predictions_id_fixture_unique unique (id, fixture_id)
);

comment on table public.predictions is
  'Every prediction ever issued. Published rows are immutable and kept permanently.';

-- At most one live (published) prediction per fixture per model.
create unique index predictions_one_published_per_fixture
  on public.predictions (fixture_id, model_name) where status = 'published';

create index predictions_fixture_generated_idx on public.predictions (fixture_id, generated_at desc);
create index predictions_published_idx on public.predictions (published_at desc) where status = 'published';
create index predictions_model_idx on public.predictions (model_name, model_version);
create index predictions_superseded_by_idx on public.predictions (superseded_by) where superseded_by is not null;

alter table public.predictions enable row level security;

create trigger predictions_set_updated_at
  before update on public.predictions
  for each row execute function public.set_updated_at();

-- New predictions always start as drafts (scorelines are attached before publishing).
create or replace function public.predictions_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> 'draft' then
    raise exception 'Predictions must be inserted as draft and published with publish_prediction()'
      using errcode = '23514';
  end if;
  new.published_at  := null;
  new.superseded_at := null;
  new.superseded_by := null;
  return new;
end;
$$;

create trigger predictions_before_insert
  before insert on public.predictions
  for each row execute function public.predictions_before_insert();

create or replace function public.predictions_enforce_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  c_lifecycle_cols constant text[] :=
    array['status', 'published_at', 'superseded_at', 'superseded_by', 'voided_reason', 'updated_at'];
  v_kickoff     timestamptz;
  v_score_count integer;
  v_score_sum   numeric;
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'Prediction % is %; only draft predictions can be deleted', old.id, old.status
        using errcode = '42501';
    end if;
    return old;
  end if;

  -- UPDATE ------------------------------------------------------------------
  -- Lifecycle timestamps are owned by this trigger.
  new.published_at  := old.published_at;
  new.superseded_at := old.superseded_at;

  if old.status = 'void' then
    raise exception 'Prediction % is void and cannot be modified', old.id using errcode = '42501';
  end if;

  if old.status <> 'draft'
     and (to_jsonb(new) - c_lifecycle_cols) is distinct from (to_jsonb(old) - c_lifecycle_cols) then
    raise exception 'Prediction % is %; model outputs are immutable', old.id, old.status
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    if not (
         (old.status = 'draft'      and new.status in ('published', 'void'))
      or (old.status = 'published'  and new.status in ('superseded', 'void'))
      or (old.status = 'superseded' and new.status = 'void')
    ) then
      raise exception 'Invalid prediction status transition % -> %', old.status, new.status
        using errcode = '23514';
    end if;

    if new.status = 'published' then
      select kickoff_at into v_kickoff from public.fixtures where id = new.fixture_id;
      if v_kickoff <= now() then
        raise exception 'Cannot publish a prediction after kickoff (fixture %)', new.fixture_id
          using errcode = '23514';
      end if;

      select count(*), coalesce(sum(probability), 0)
        into v_score_count, v_score_sum
      from public.prediction_scores
      where prediction_id = new.id;

      if v_score_count = 0 then
        raise exception 'Prediction % has no scoreline probabilities', new.id using errcode = '23514';
      end if;
      if v_score_sum > 1.000001 then
        raise exception 'Scoreline probabilities for prediction % sum to % (> 1)', new.id, v_score_sum
          using errcode = '23514';
      end if;

      new.published_at := now();
    elsif new.status = 'superseded' then
      new.superseded_at := now();
    end if;
  end if;

  if new.superseded_by is distinct from old.superseded_by and new.status <> 'superseded' then
    raise exception 'superseded_by can only be set when superseding a prediction' using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger predictions_enforce_lifecycle
  before update or delete on public.predictions
  for each row execute function public.predictions_enforce_lifecycle();

-- -----------------------------------------------------------------------------
-- prediction_scores (exact scoreline probabilities, one row per scoreline)
-- -----------------------------------------------------------------------------
create table public.prediction_scores (
  id             uuid primary key default gen_random_uuid(),
  prediction_id  uuid not null references public.predictions (id) on delete cascade,
  home_goals     smallint not null check (home_goals between 0 and 20),
  away_goals     smallint not null check (away_goals between 0 and 20),
  probability    numeric(9, 8) not null check (probability between 0 and 1),
  rank           smallint check (rank > 0),   -- 1 = most likely scoreline
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint prediction_scores_scoreline_unique unique (prediction_id, home_goals, away_goals)
);

comment on table public.prediction_scores is
  'Exact scoreline probability matrix for a prediction. Frozen once the prediction leaves draft.';

create index prediction_scores_prediction_prob_idx
  on public.prediction_scores (prediction_id, probability desc);

alter table public.prediction_scores enable row level security;

create trigger prediction_scores_set_updated_at
  before update on public.prediction_scores
  for each row execute function public.set_updated_at();

-- Scorelines can only be written while their prediction is a draft.
-- (During a cascade from deleting a draft the parent is already gone: allowed.)
create or replace function public.prediction_scores_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.prediction_status;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    select status into v_status from public.predictions where id = old.prediction_id;
    if v_status is not null and v_status <> 'draft' then
      raise exception 'Scorelines of % prediction % are immutable', v_status, old.prediction_id
        using errcode = '42501';
    end if;
  end if;

  if tg_op in ('INSERT', 'UPDATE') then
    select status into v_status from public.predictions where id = new.prediction_id;
    if v_status is not null and v_status <> 'draft' then
      raise exception 'Scorelines of % prediction % are immutable', v_status, new.prediction_id
        using errcode = '42501';
    end if;
    return new;
  end if;

  return old;
end;
$$;

create trigger prediction_scores_guard
  before insert or update or delete on public.prediction_scores
  for each row execute function public.prediction_scores_guard();

-- -----------------------------------------------------------------------------
-- prediction_results (evaluation of a prediction against the actual result)
-- -----------------------------------------------------------------------------
create table public.prediction_results (
  id                      uuid primary key default gen_random_uuid(),
  prediction_id           uuid not null unique,
  fixture_id              uuid not null,
  predicted_outcome       public.match_outcome not null,
  predicted_home_goals    smallint not null check (predicted_home_goals >= 0),
  predicted_away_goals    smallint not null check (predicted_away_goals >= 0),
  actual_home_goals       smallint not null check (actual_home_goals >= 0),
  actual_away_goals       smallint not null check (actual_away_goals >= 0),
  actual_outcome          public.match_outcome generated always as (
                            case
                              when actual_home_goals > actual_away_goals then 'home'::public.match_outcome
                              when actual_home_goals < actual_away_goals then 'away'::public.match_outcome
                              else 'draw'::public.match_outcome
                            end
                          ) stored,
  outcome_correct         boolean generated always as (
                            predicted_outcome =
                            case
                              when actual_home_goals > actual_away_goals then 'home'::public.match_outcome
                              when actual_home_goals < actual_away_goals then 'away'::public.match_outcome
                              else 'draw'::public.match_outcome
                            end
                          ) stored,
  exact_score_correct     boolean generated always as (
                            predicted_home_goals = actual_home_goals
                            and predicted_away_goals = actual_away_goals
                          ) stored,
  prob_actual_outcome     numeric(7, 6) not null check (prob_actual_outcome between 0 and 1),
  prob_actual_score       numeric(9, 8) not null check (prob_actual_score between 0 and 1),
  brier_score             numeric(8, 6) not null check (brier_score between 0 and 2),
  log_loss                numeric(10, 6) not null check (log_loss >= 0),
  ranked_probability_score numeric(8, 6) check (ranked_probability_score between 0 and 1),
  goals_abs_error         numeric(6, 3) check (goals_abs_error >= 0),  -- |xG - goals| summed over both teams
  evaluated_at            timestamptz not null default now(),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),

  -- The evaluated prediction must belong to this fixture ...
  constraint prediction_results_prediction_fk
    foreign key (prediction_id, fixture_id)
    references public.predictions (id, fixture_id)
    on delete restrict,
  -- ... and the fixture must have a recorded result.
  constraint prediction_results_match_result_fk
    foreign key (fixture_id)
    references public.match_results (fixture_id)
    on delete restrict
);

create index prediction_results_fixture_idx on public.prediction_results (fixture_id);
create index prediction_results_evaluated_idx on public.prediction_results (evaluated_at desc);

alter table public.prediction_results enable row level security;

create trigger prediction_results_set_updated_at
  before update on public.prediction_results
  for each row execute function public.set_updated_at();

create or replace function public.prediction_results_validate()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.prediction_status;
begin
  select status into v_status from public.predictions where id = new.prediction_id;
  if v_status not in ('published', 'superseded') then
    raise exception 'Only published or superseded predictions can be evaluated (prediction % is %)',
      new.prediction_id, v_status
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger prediction_results_validate
  before insert or update of prediction_id on public.prediction_results
  for each row execute function public.prediction_results_validate();

-- -----------------------------------------------------------------------------
-- publish_prediction(): atomically publish a draft and supersede the previous
-- published prediction for the same fixture and model.
-- SECURITY INVOKER: callers are subject to RLS, so only admins (or the
-- service role) can use it.
-- -----------------------------------------------------------------------------
create or replace function public.publish_prediction(p_prediction_id uuid)
returns public.predictions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_prediction public.predictions;
  v_previous   uuid;
begin
  select * into v_prediction
  from public.predictions
  where id = p_prediction_id
  for update;

  if not found then
    raise exception 'Prediction % not found', p_prediction_id using errcode = 'P0002';
  end if;
  if v_prediction.status <> 'draft' then
    raise exception 'Prediction % is % (expected draft)', p_prediction_id, v_prediction.status
      using errcode = '23514';
  end if;

  select id into v_previous
  from public.predictions
  where fixture_id = v_prediction.fixture_id
    and model_name = v_prediction.model_name
    and status = 'published'
  for update;

  if v_previous is not null then
    update public.predictions
    set status = 'superseded', superseded_by = p_prediction_id
    where id = v_previous;
  end if;

  update public.predictions
  set status = 'published'
  where id = p_prediction_id
  returning * into v_prediction;

  return v_prediction;
end;
$$;

revoke execute on function public.publish_prediction(uuid) from public, anon;
grant execute on function public.publish_prediction(uuid) to authenticated, service_role;
