-- =============================================================================
-- GoalPredict · 0007 · Table privileges and Row Level Security policies
-- =============================================================================
-- Access model
--   anon (public visitors)  : read active leagues, seasons, teams, team form,
--                             and PUBLISHED fixtures / predictions (+ their
--                             results, stats, scorelines, evaluations).
--   authenticated (users)   : same as anon, plus their own profile and favourites.
--   authenticated + admin   : read everything, manage football data & predictions.
--   service_role            : bypasses RLS. Server-side jobs only — never shipped
--                             to the browser.
--
-- RLS is already enabled on every table (in the migration that created it).
-- Privileges are granted explicitly so nothing relies on Supabase defaults.

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;

grant select on
  public.leagues, public.seasons, public.teams,
  public.fixtures, public.match_results, public.team_match_stats, public.team_form,
  public.predictions, public.prediction_scores, public.prediction_results
to anon, authenticated;

-- Writes are granted to authenticated, then narrowed to admins by RLS.
grant insert, update, delete on
  public.leagues, public.seasons, public.teams,
  public.fixtures, public.match_results, public.team_match_stats, public.team_form,
  public.predictions, public.prediction_scores, public.prediction_results
to authenticated;

grant select, insert, update, delete on public.api_sync_logs to authenticated;
grant select, insert, delete on public.user_favorites to authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, role) on public.profiles to authenticated;

grant all on all tables in schema public to service_role;

-- -----------------------------------------------------------------------------
-- Public read policies
-- -----------------------------------------------------------------------------
create policy "Public can read active leagues"
  on public.leagues for select
  to anon, authenticated
  using (is_active or (select public.is_admin()));

create policy "Public can read seasons"
  on public.seasons for select
  to anon, authenticated
  using (true);

create policy "Public can read teams"
  on public.teams for select
  to anon, authenticated
  using (true);

create policy "Public can read team form"
  on public.team_form for select
  to anon, authenticated
  using (true);

create policy "Public can read published fixtures"
  on public.fixtures for select
  to anon, authenticated
  using (is_published or (select public.is_admin()));

create policy "Public can read results of published fixtures"
  on public.match_results for select
  to anon, authenticated
  using (
    (select public.is_admin())
    or exists (
      select 1 from public.fixtures f
      where f.id = match_results.fixture_id and f.is_published
    )
  );

create policy "Public can read stats of published fixtures"
  on public.team_match_stats for select
  to anon, authenticated
  using (
    (select public.is_admin())
    or exists (
      select 1 from public.fixtures f
      where f.id = team_match_stats.fixture_id and f.is_published
    )
  );

create policy "Public can read published predictions"
  on public.predictions for select
  to anon, authenticated
  using (
    (select public.is_admin())
    or (
      status = 'published'
      and exists (
        select 1 from public.fixtures f
        where f.id = predictions.fixture_id and f.is_published
      )
    )
  );

create policy "Public can read scorelines of published predictions"
  on public.prediction_scores for select
  to anon, authenticated
  using (
    (select public.is_admin())
    or exists (
      select 1
      from public.predictions p
      join public.fixtures f on f.id = p.fixture_id
      where p.id = prediction_scores.prediction_id
        and p.status = 'published'
        and f.is_published
    )
  );

create policy "Public can read evaluations of published predictions"
  on public.prediction_results for select
  to anon, authenticated
  using (
    (select public.is_admin())
    or exists (
      select 1
      from public.predictions p
      join public.fixtures f on f.id = p.fixture_id
      where p.id = prediction_results.prediction_id
        and p.status = 'published'
        and f.is_published
    )
  );

-- -----------------------------------------------------------------------------
-- Admin write policies for football data and predictions
-- (one policy per command, as recommended by Supabase)
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'leagues', 'seasons', 'teams',
    'fixtures', 'match_results', 'team_match_stats', 'team_form',
    'predictions', 'prediction_scores', 'prediction_results'
  ]
  loop
    execute format(
      'create policy "Admins can insert %1$s" on public.%1$I for insert to authenticated
         with check ((select public.is_admin()))', t);
    execute format(
      'create policy "Admins can update %1$s" on public.%1$I for update to authenticated
         using ((select public.is_admin())) with check ((select public.is_admin()))', t);
    execute format(
      'create policy "Admins can delete %1$s" on public.%1$I for delete to authenticated
         using ((select public.is_admin()))', t);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- api_sync_logs: administrators only (jobs write with service_role)
-- -----------------------------------------------------------------------------
create policy "Admins can read sync logs"
  on public.api_sync_logs for select
  to authenticated
  using ((select public.is_admin()));

create policy "Admins can insert sync logs"
  on public.api_sync_logs for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "Admins can update sync logs"
  on public.api_sync_logs for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Admins can delete sync logs"
  on public.api_sync_logs for delete
  to authenticated
  using ((select public.is_admin()));

-- -----------------------------------------------------------------------------
-- user_favorites: each user manages only their own rows
-- -----------------------------------------------------------------------------
create policy "Users can read own favorites"
  on public.user_favorites for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Users can add own favorites"
  on public.user_favorites for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "Users can remove own favorites"
  on public.user_favorites for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- profiles: users see/edit their own; admins see/edit all.
-- Role changes by non-admins are blocked by the prevent_role_escalation trigger.
-- -----------------------------------------------------------------------------
create policy "Users can read own profile"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()))
  with check (id = (select auth.uid()) or (select public.is_admin()));
