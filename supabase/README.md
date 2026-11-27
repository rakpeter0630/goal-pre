# GoalPredict · Supabase database

```
supabase/
├── migrations/
│   ├── 20261127000001_extensions_and_helpers.sql   enums, set_updated_at()
│   ├── 20261127000002_profiles_and_roles.sql       profiles, is_admin(), signup trigger, role-escalation guard
│   ├── 20261127000003_leagues_seasons_teams.sql    leagues, seasons, teams
│   ├── 20261127000004_fixtures_results_stats.sql   fixtures, match_results, team_match_stats, team_form
│   ├── 20261127000005_predictions.sql              predictions, prediction_scores, prediction_results, publish_prediction()
│   ├── 20261127000006_sync_logs_and_favorites.sql  api_sync_logs, user_favorites
│   ├── 20261127000007_rls_policies.sql             privileges + all RLS policies
│   └── 20261127000008_api_cache_and_quota.sql      api_cache, api_request_usage + consume_api_request(), fixture auto-publish, details_synced_at
├── seed.sql                                        supported leagues (idempotent)
└── tests/database_behaviour.sql                    constraint / trigger / RLS tests (local only, rolls back)
```

Migrations must run **in filename order**. Each file is self-contained and runs in a single transaction under the Supabase CLI.

---

## Option A — Supabase CLI (recommended)

Install the CLI (`brew install supabase/tap/supabase`) and Docker Desktop, then from the project root:

```bash
# 1. One-time setup: creates supabase/config.toml (keeps the existing migrations/ folder)
supabase init

# 2. Local development: start the local stack, apply every migration, run seed.sql
supabase start
supabase db reset

# 3. Run the behaviour tests against the local database
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/database_behaviour.sql
# -> ends with "ALL TESTS PASSED"

# 4. Deploy to your hosted project
supabase login
supabase link --project-ref <your-project-ref>
supabase db push --remote --yes  # CLI 3.x: plain `db push` targets the LOCAL database
# Optional, the first time only: load the league catalogue
psql "<connection string from Dashboard → Connect>" -f supabase/seed.sql

# 5. Generate TypeScript types for the app
supabase gen types typescript --linked > src/infrastructure/supabase/database.types.ts
```

`db push` records applied migrations in `supabase_migrations.schema_migrations`, so it is safe to run on every deploy (for example from CI).

## Option B — Dashboard SQL Editor (no CLI)

1. Open **Dashboard → SQL Editor → New query**.
2. Paste the contents of `20261127000001_…sql`, click **Run**, and confirm it succeeds.
3. Repeat for `…0002` through `…0008`, **in order**.
4. Run `seed.sql`.

This works for a first install, but nothing records which migrations were applied. Switch to the CLI before you write the next migration.

## Create the first administrator

Sign up through the app (or **Dashboard → Authentication → Add user**). A `profiles` row is created automatically with role `user`. Then promote that user from the SQL Editor, which runs as `postgres` and is trusted:

```sql
update public.profiles
set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```

Once you have one admin, that admin can promote others through the app. Non-admins cannot change any role, including their own; the `prevent_role_escalation` trigger blocks it.

---

## Keys: what goes where

| Key | Where it may live | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | public |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` (publishable key) | browser + server | safe to expose **because** RLS is enabled on every table |
| `SUPABASE_SERVICE_ROLE_KEY` (secret key) | **server only**: Vercel env vars, cron jobs | bypasses RLS. Never prefix it with `NEXT_PUBLIC_`, never import it from a client component, never commit it |

In the app, only `src/infrastructure/supabase/clients.ts` reads the service-role key, and that module starts with `import 'server-only'`. A client import then fails the build. The service-role key is used only by sync and prediction jobs. Admin screens use the signed-in user's session, so RLS and `is_admin()` still apply to them.

If the service-role key ever leaks, rotate it under **Dashboard → Project Settings → API Keys** and update Vercel.

---

## Rules the database enforces

| Rule | How |
|---|---|
| No duplicate provider fixtures | `unique (external_provider, external_id)` on `fixtures` (also on leagues, seasons, teams). Manual fixtures get provider `manual` plus a generated id. |
| Fixture season belongs to fixture league | composite FK `(season_id, league_id) → seasons(id, league_id)` |
| Predictions are permanent | inserted as `draft`. After publishing, model outputs are frozen. Only `draft` rows can be deleted, and this holds for `service_role` too, because triggers apply to every role. Fixtures with predictions cannot be deleted (`ON DELETE RESTRICT`). |
| Lifecycle | `draft → published → superseded`; `draft/published/superseded → void` (requires `voided_reason`) |
| One live prediction per fixture and model | partial unique index `where status = 'published'` |
| No hindsight predictions | publishing fails at or after `kickoff_at` |
| Scorelines stored separately | `prediction_scores`, one row per `(home_goals, away_goals)`. Editable only while the parent prediction is a draft. Publishing requires at least one row and a total probability ≤ 1. |
| Evaluations match their fixture | composite FK `prediction_results(prediction_id, fixture_id) → predictions(id, fixture_id)` plus an FK to `match_results(fixture_id)` |

### Publishing a prediction (app or job)

```sql
-- 1. insert the prediction as a draft (status defaults to 'draft')
-- 2. insert its scoreline rows into prediction_scores
-- 3. publish it; any previous published prediction is superseded atomically:
select * from public.publish_prediction('<prediction-uuid>');
```

From TypeScript: `supabase.rpc('publish_prediction', { p_prediction_id: id })`.

## Access summary

| Table | anon / signed-in user | admin | service_role |
|---|---|---|---|
| leagues | read active | full | full (bypasses RLS) |
| seasons, teams, team_form | read | full | full |
| fixtures | read where `is_published` | full | full |
| match_results, team_match_stats | read for published fixtures | full | full |
| predictions | read `status = 'published'` on published fixtures | full (permanence triggers still apply) | full (triggers still apply) |
| prediction_scores, prediction_results | read for publicly visible predictions | full | full |
| api_sync_logs | none | full | full |
| user_favorites | own rows: read / add / remove (signed-in users only) | own rows | full |
| profiles | own row: read / update `display_name` | all rows | full |
