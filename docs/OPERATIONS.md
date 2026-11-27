# Operations: admin dashboard and background jobs

## Jobs

| Job | What it does | API-Football requests | Writes |
|---|---|---|---|
| `sync-leagues` | Seasons and coverage for active leagues | 1 | `seasons` |
| `sync-teams` | Current-season teams | 1 per league | `teams` |
| `sync-fixtures` | Fixtures from 3 days ago to 14 days ahead, including **final results** | 1 per league | `fixtures`, `match_results` |
| `sync-match-details` | **Team statistics** (xG, shots, …) for newly finished matches | 1 per 20 matches | `team_match_stats` |
| `reconcile-predictions` | Scores published predictions against final results | 0 | `prediction_results` |
| `generate-predictions` | Predicts fixtures in the next 72 h, and refreshes once within 24 h of kick-off | 0 | `predictions`, `prediction_scores` |

Every run writes one row to `api_sync_logs`, whether it succeeds, partly succeeds or fails. That table feeds the admin overview.

### Why re-running is always safe

- **No duplicates.**
  - Fixtures, teams and seasons are upserted on `(external_provider, external_id)`, which has a unique constraint. A second run updates rows instead of inserting them.
  - Results and statistics are upserted on `fixture_id` and `(fixture_id, team_id)`.
- **Decisions come from stored state.**
  - `generate-predictions` issues a prediction only when one is missing, the model version changed, or it is the one final refresh inside 24 h. Running it twice does nothing the second time.
  - `reconcile-predictions` only evaluates predictions that have no evaluation, or whose result was corrected afterwards. It upserts on `prediction_id`.
- **History is permanent.** A new prediction *supersedes* the previous one, and database triggers stop published predictions from being edited or deleted. Drafts left by an interrupted run are cleaned up at the start of the next run.
- **No overlap.** A lease lock (`job_locks`, 15 min) lets only one run of a job proceed at a time, whether it comes from the schedule, a manual dispatch or the admin dashboard. A crashed run's lock expires on its own.
- **API limit.** `consume_api_request()` reserves each request atomically in Postgres before it is sent, and the provider's own remaining-quota header corrects the count. Daily shares by priority:

  | Priority | Share of daily limit |
  |---|---|
  | Results | 100 % |
  | Match details | 85 % |
  | Low-priority syncs | 60 % |

  When the budget runs out, the run stops and is logged as `partial`. It is not retried in a loop.

## GitHub Actions setup

> First-time setup of all services (GitHub, Supabase, Vercel, secrets, migrations) is covered step by step in [DEPLOYMENT.md](DEPLOYMENT.md). Database migrations run from `.github/workflows/db-migrate.yml`.

The workflow files are `.github/workflows/scheduled-sync.yml` (jobs) and `.github/workflows/ci.yml` (type-check, tests, build).

They expect `goal-pre` to be the repository root. Today `goal-pre` sits inside the git repository of your home directory, so create a dedicated repository first:

```bash
cd ~/Desktop/goal-pre
git init
git add .
git commit -m "Initial commit"
git remote add origin git@github.com:<you>/goal-predict.git
git push -u origin main
```

1. **Create an environment.** Go to Settings → Environments → **New environment** and name it `production`. Optionally restrict it to the `main` branch under Deployment branches.
2. **Add environment secrets.** Settings → Environments → `production` → **Add secret**:

   | Secret | Value |
   |---|---|
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API Keys → secret (service role) key |
   | `API_FOOTBALL_KEY` | Your API-Football key |

3. **Optionally add variables** (Settings → Variables): `API_FOOTBALL_DAILY_LIMIT` (default `100`) and `API_FOOTBALL_PER_MINUTE_LIMIT` (default `10`). Set them to your plan's limits.
4. **Enable Actions** if the repository has them disabled. Scheduled workflows run only from the default branch.
5. **First run.** Go to Actions → **Scheduled sync** → **Run workflow** and run these jobs in order:
   1. `sync-leagues`
   2. `sync-teams`
   3. `pipeline` (= sync-fixtures → sync-match-details → reconcile-predictions → generate-predictions)

**Schedules (UTC).** GitHub may delay scheduled runs by several minutes.

| Schedule | Jobs |
|---|---|
| Every 6 h at :05 | The pipeline |
| Daily 03:20 | `sync-leagues` |
| Mondays 03:40 | `sync-teams` |

With 11 leagues this uses about 55 of 100 daily requests.

**Retrying a failure.**

- Open the failed run and choose **Re-run failed jobs**, or **Run workflow** with a single job.
- The step summary shows each job's counts, and the job's `api_sync_logs` row has the detailed error.
- Exit codes:

  | Exit code | Meaning | Shown as |
  |---|---|---|
  | `1` | The job failed | Red |
  | `0` | Partial run, e.g. the daily quota ran out | Warning annotation |
  | `0` | Skipped because another run holds the lock | Notice |

**Secret hygiene.**

- Secrets are only passed as environment variables to the job step. They are never echoed or included in errors.
- Rotate the service-role key in Supabase, then update the GitHub secret and the Vercel variable.
- The workflow requests only `contents: read`.

## Admin dashboard

| Page | Purpose |
|---|---|
| `/admin` | API requests today vs limit, 14-day usage, failed/partial runs (7 days) with errors, recent runs, active locks, prediction coverage, buttons to run every job |
| `/admin/leagues` | Activate leagues, auto-publish setting, display order, add a competition, choose the current season, sync leagues and teams |
| `/admin/fixtures` | Fixtures by date range, status and league; prediction and sync state; publish or hide; sync fixtures and statistics |
| `/admin/predictions` | Full prediction history (published, superseded, draft, void) with evaluations; generate and reconcile |
| `/admin/reports` | Accuracy, Brier, log loss, RPS, calibration, by league and by model version |

### Access control (three layers)

1. **`proxy.ts`** sends signed-out visitors from `/admin` to `/login`.
2. **Server checks.** The `admin/layout.tsx` check and *every* server action call `requireAdmin()`. A server action is a public POST endpoint, so the layout check alone is not enough. The check uses `supabase.auth.getUser()`, which verifies the token with Supabase, and `profiles.role = 'admin'`.
3. **Database rules.** Admin reads and edits use the admin's own session, so RLS (`is_admin()`) authorises every statement again. Only background jobs use the service role, and only after the admin check.

**Make yourself an administrator.** Sign up, then run this in the Supabase SQL editor:

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```

**Running jobs from the dashboard** happens inside the web request, which is fine for normal volumes (60 s limit). The Vercel project needs these server-only variables:

- `SUPABASE_SERVICE_ROLE_KEY`
- `API_FOOTBALL_KEY`
- `FOOTBALL_DATA_PROVIDER=api-football`

## Local development

```bash
nvm install 22          # Node ≥ 22.12 is required (Tailwind 4 / Vitest 5)
npm ci
npm run dev:fixtures    # simulated data, no Supabase needed; refused in production
npm run job -- sync-fixtures   # run a job against the Supabase project in .env.local
```

The workflow's job runner is `scripts/run-job.ts`. It runs under the `react-server` export condition so the `server-only` guards resolve.
