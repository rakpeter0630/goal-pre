-- GoalPredict · database behaviour tests (constraints, lifecycle triggers, RLS)
-- Run against a LOCAL database only:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/database_behaviour.sql
-- Everything runs in one transaction and is rolled back.
begin;
\set ON_ERROR_STOP 1
-- ---------- fixtures (as postgres) ----------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@x.com'),
  ('00000000-0000-0000-0000-00000000000b', 'user@x.com');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
insert into seasons (id, league_id, name, start_date, end_date, is_current)
  select '10000000-0000-0000-0000-000000000001', id, '2026/27', '2026-08-01', '2027-05-31', true from leagues where slug = 'premier-league';
insert into teams (id, slug, name) values
  ('20000000-0000-0000-0000-000000000001', 'arsenal', 'Arsenal'),
  ('20000000-0000-0000-0000-000000000002', 'chelsea', 'Chelsea');
insert into fixtures (id, league_id, season_id, home_team_id, away_team_id, kickoff_at, is_published, external_provider, external_id)
select v.id::uuid, l.id, '10000000-0000-0000-0000-000000000001',
       '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', v.k, v.pub, 'api-football', v.ext
from leagues l, (values
  ('30000000-0000-0000-0000-000000000001', now() + interval '3 days', true,  '1001'),
  ('30000000-0000-0000-0000-000000000002', now() + interval '3 days', false, '1002')) v(id, k, pub, ext)
where l.slug = 'premier-league';

create function pg_temp.expect_fail(stmt text, label text) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'FAIL (no error): %', label;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok  %  -> %', label, sqlerrm;
end $$;
create function pg_temp.expect_rows(q text, n int, label text) returns void language plpgsql as $$
declare c int;
begin
  execute 'select count(*) from (' || q || ') s' into c;
  if c <> n then raise exception 'FAIL %: expected % rows, got %', label, n, c; end if;
  raise notice 'ok  %  (% rows)', label, c;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

select pg_temp.expect_fail($q$insert into fixtures (league_id, season_id, home_team_id, away_team_id, kickoff_at, external_provider, external_id)
  select league_id, season_id, home_team_id, away_team_id, now(), 'api-football', '1001' from fixtures limit 1$q$, 'duplicate external fixture id');
select pg_temp.expect_fail($q$insert into fixtures (league_id, season_id, home_team_id, away_team_id, kickoff_at)
  select (select id from leagues where slug='la-liga'), season_id, home_team_id, away_team_id, now() from fixtures limit 1$q$, 'season/league mismatch');
select pg_temp.expect_fail($q$insert into team_match_stats (fixture_id, team_id, is_home) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', true)$q$, 'stats team on wrong side');

-- ---------- admin workflow ----------
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a"}', false);

insert into predictions (id, fixture_id, model_version, expected_goals_home, expected_goals_away,
  prob_home_win, prob_draw, prob_away_win, most_likely_home_goals, most_likely_away_goals)
values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', '1.0.0',
  1.6, 1.1, 0.48, 0.26, 0.26, 1, 1);
select pg_temp.expect_fail($q$select publish_prediction('40000000-0000-0000-0000-000000000001')$q$, 'publish without scorelines');
insert into prediction_scores (prediction_id, home_goals, away_goals, probability, rank) values
  ('40000000-0000-0000-0000-000000000001', 1, 1, 0.12, 1),
  ('40000000-0000-0000-0000-000000000001', 1, 0, 0.11, 2),
  ('40000000-0000-0000-0000-000000000001', 2, 1, 0.09, 3);
select status, published_at is not null as has_published_at from publish_prediction('40000000-0000-0000-0000-000000000001');

select pg_temp.expect_fail($q$update predictions set prob_draw = 0.3 where id = '40000000-0000-0000-0000-000000000001'$q$, 'edit published outputs');
select pg_temp.expect_fail($q$delete from predictions where id = '40000000-0000-0000-0000-000000000001'$q$, 'delete published prediction');
select pg_temp.expect_fail($q$update prediction_scores set probability = 0.5 where prediction_id = '40000000-0000-0000-0000-000000000001'$q$, 'edit published scoreline');
select pg_temp.expect_fail($q$insert into prediction_scores (prediction_id, home_goals, away_goals, probability) values ('40000000-0000-0000-0000-000000000001', 3, 3, 0.01)$q$, 'add scoreline to published');
select pg_temp.expect_fail($q$insert into predictions (fixture_id, model_version, status, expected_goals_home, expected_goals_away, prob_home_win, prob_draw, prob_away_win, most_likely_home_goals, most_likely_away_goals)
  values ('30000000-0000-0000-0000-000000000001', '1.0.0', 'published', 1, 1, 0.4, 0.3, 0.3, 1, 1)$q$, 'insert directly as published');
select pg_temp.expect_fail($q$insert into predictions (fixture_id, model_version, expected_goals_home, expected_goals_away, prob_home_win, prob_draw, prob_away_win, most_likely_home_goals, most_likely_away_goals)
  values ('30000000-0000-0000-0000-000000000001', '1.0.0', 1, 1, 0.5, 0.5, 0.5, 1, 1)$q$, '1X2 does not sum to 1');

-- second prediction supersedes the first
insert into predictions (id, fixture_id, model_version, expected_goals_home, expected_goals_away,
  prob_home_win, prob_draw, prob_away_win, most_likely_home_goals, most_likely_away_goals)
values ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', '1.0.1',
  1.7, 1.0, 0.52, 0.25, 0.23, 1, 0);
insert into prediction_scores (prediction_id, home_goals, away_goals, probability, rank) values
  ('40000000-0000-0000-0000-000000000002', 1, 0, 0.13, 1);
select id, status from publish_prediction('40000000-0000-0000-0000-000000000002');
select id, status, superseded_by is not null as linked, superseded_at is not null as stamped from predictions order by id;

-- a draft can be deleted (cascades its scorelines)
insert into predictions (id, fixture_id, model_version, expected_goals_home, expected_goals_away,
  prob_home_win, prob_draw, prob_away_win, most_likely_home_goals, most_likely_away_goals)
values ('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001', '1.0.2', 1, 1, 0.4, 0.3, 0.3, 1, 1);
insert into prediction_scores (prediction_id, home_goals, away_goals, probability) values ('40000000-0000-0000-0000-000000000003', 0, 0, 0.1);
delete from predictions where id = '40000000-0000-0000-0000-000000000003';
select pg_temp.expect_rows($q$select 1 from prediction_scores where prediction_id = '40000000-0000-0000-0000-000000000003'$q$, 0, 'draft delete cascaded');

-- result + evaluation
insert into match_results (fixture_id, home_goals, away_goals, home_goals_ht, away_goals_ht, source)
values ('30000000-0000-0000-0000-000000000001', 1, 0, 0, 0, 'api-football');
insert into prediction_results (prediction_id, fixture_id, predicted_outcome, predicted_home_goals, predicted_away_goals,
  actual_home_goals, actual_away_goals, prob_actual_outcome, prob_actual_score, brier_score, log_loss)
values ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'home', 1, 0, 1, 0, 0.52, 0.13, 0.34, 0.65);
select actual_outcome, outcome_correct, exact_score_correct from prediction_results;
select pg_temp.expect_fail($q$delete from fixtures where id = '30000000-0000-0000-0000-000000000001'$q$, 'delete fixture with predictions');

-- admin can see sync logs & unpublished fixtures
insert into api_sync_logs (provider, job_name, triggered_by) values ('api-football', 'sync-fixtures', 'admin');
select pg_temp.expect_rows('select 1 from fixtures', 2, 'admin sees all fixtures');

-- ---------- regular user ----------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b"}', false);
select pg_temp.expect_rows('select 1 from fixtures', 1, 'user sees only published fixtures');
select pg_temp.expect_rows('select 1 from predictions', 1, 'user sees only the published prediction');
select pg_temp.expect_rows('select 1 from prediction_scores', 1, 'user sees scorelines of published prediction only');
select pg_temp.expect_rows('select 1 from api_sync_logs', 0, 'user cannot see sync logs');
select pg_temp.expect_rows('select 1 from profiles', 1, 'user sees only own profile');
select pg_temp.expect_fail($q$insert into teams (slug, name) values ('hacker-fc', 'Hacker FC')$q$, 'user inserts team');
update fixtures set is_published = true where id = '30000000-0000-0000-0000-000000000002';
select pg_temp.expect_fail($q$update profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000b'$q$, 'user self-promotes');
update profiles set display_name = 'Bob' where id = '00000000-0000-0000-0000-00000000000b';
insert into user_favorites (team_id) values ('20000000-0000-0000-0000-000000000001');
select pg_temp.expect_fail($q$insert into user_favorites (user_id, team_id) values ('00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002')$q$, 'favorite for another user');
select pg_temp.expect_fail($q$insert into user_favorites (team_id) values ('20000000-0000-0000-0000-000000000001')$q$, 'duplicate favorite');
select pg_temp.expect_rows('select 1 from user_favorites', 1, 'user sees own favorite');

-- ---------- anonymous visitor ----------
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select pg_temp.expect_rows('select 1 from fixtures', 1, 'anon sees published fixtures');
select pg_temp.expect_rows('select 1 from predictions', 1, 'anon sees published prediction');
select pg_temp.expect_rows('select 1 from match_results', 1, 'anon sees result of published fixture');
select pg_temp.expect_rows('select 1 from prediction_results', 1, 'anon sees evaluation');
select pg_temp.expect_rows('select 1 from leagues', 11, 'anon sees leagues');
select pg_temp.expect_fail('select 1 from api_sync_logs', 'anon reads sync logs');
select pg_temp.expect_fail('select 1 from user_favorites', 'anon reads favorites');
select pg_temp.expect_fail($q$insert into leagues (slug, name, type) values ('x', 'X', 'domestic_league')$q$, 'anon inserts league');
reset role;

-- ---------- service role (server jobs) bypasses RLS, but not permanence ----------
set role service_role;
select pg_temp.expect_rows('select 1 from predictions', 2, 'service_role sees all predictions');
select pg_temp.expect_fail($q$delete from predictions where id = '40000000-0000-0000-0000-000000000001'$q$, 'service_role deletes superseded prediction');
reset role;
select pg_temp.expect_rows($q$select 1 from fixtures where id = '30000000-0000-0000-0000-000000000002' and is_published$q$, 0, 'user update of fixture had no effect');
select pg_temp.expect_rows($q$select 1 from profiles where display_name = 'Bob'$q$, 1, 'user updated own display name');
\echo ALL TESTS PASSED
rollback;
