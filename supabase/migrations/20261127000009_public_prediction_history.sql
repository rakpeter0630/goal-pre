-- =============================================================================
-- GoalPredict · 0009 · Prediction history view for the public site
-- =============================================================================
-- Evaluated predictions joined with their fixture, so history pages can filter
-- by league and paginate in SQL.
--
-- security_invoker = true: the view runs with the caller's privileges, so the
-- RLS policies on prediction_results, predictions and fixtures still apply.
-- Visitors see only published predictions of published fixtures.

create view public.public_prediction_history
with (security_invoker = true)
as
select
  pr.prediction_id,
  pr.fixture_id,
  f.league_id,
  f.kickoff_at,
  f.home_team_id,
  f.away_team_id,
  p.model_version,
  p.prob_home_win,
  p.prob_draw,
  p.prob_away_win,
  p.expected_goals_home,
  p.expected_goals_away,
  pr.predicted_outcome,
  pr.actual_outcome,
  pr.predicted_home_goals,
  pr.predicted_away_goals,
  pr.actual_home_goals,
  pr.actual_away_goals,
  pr.outcome_correct,
  pr.exact_score_correct,
  pr.brier_score,
  pr.log_loss,
  pr.ranked_probability_score,
  pr.evaluated_at
from public.prediction_results pr
join public.predictions p on p.id = pr.prediction_id
join public.fixtures f on f.id = pr.fixture_id;

comment on view public.public_prediction_history is
  'Evaluated predictions with fixture context. Runs with caller privileges (RLS applies).';

revoke all on public.public_prediction_history from anon, authenticated;
grant select on public.public_prediction_history to anon, authenticated, service_role;
