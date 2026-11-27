# Deployment guide (free tiers)

GoalPredict runs on four free services. No paid hosting or AI API is required.

| Service | Role | Free-tier limits that matter |
|---|---|---|
| **GitHub** | Code, CI, scheduled jobs (Actions) | Private repos: 2,000 Actions minutes/month (this project uses about 300). Public repos: unlimited. Scheduled workflows in public repos are disabled after 60 days without repository activity. |
| **Vercel Hobby** | Hosts the Next.js site | **Personal, non-commercial use only.** Function duration limits. Cron jobs at most once a day, which is why scheduling uses GitHub Actions instead. |
| **Supabase Free** | Postgres, Auth, Row Level Security | 500 MB database (GoalPredict needs well under 100 MB per season). **Projects pause after about 7 days of inactivity.** The 6-hourly sync normally keeps the project active, and you can restore a paused project from the dashboard. No point-in-time recovery: see [backups](DATABASE_SETUP.md#backups). |
| **API-Football free** | Fixtures, results, statistics | 100 requests/day, about 10/minute, and possibly restricted season access ([check this first](API_SETUP.md#1-check-what-the-free-plan-covers)). |

The steps below take about 30–45 minutes the first time. Do them in order.

---

## 0. Prerequisites

- Accounts on GitHub, Vercel (sign in with GitHub), Supabase and API-Football.
- Node.js ≥ 22.12 locally (`nvm install 22`), and the project passing `npm ci && npm run verify`.

## 1. GitHub repository

`goal-pre` must be the **root** of its own repository. Workflow files are only picked up from `.github/workflows` at the repository root.

```bash
cd ~/Desktop/goal-pre
git init -b main
git add .
git status                 # check: no .env.local, no node_modules, no .next
npm run check:secrets      # must print ✓ before you commit
git commit -m "Initial commit"
git remote add origin git@github.com:<you>/<repo>.git
git push -u origin main
```

> Before running `git add .`, remove or move any stray copies of the project inside it (for example a nested folder with its own `.git`). Git would record them as an embedded repository.

Then, in GitHub:

1. Settings → Actions → General: allow actions, and set Workflow permissions to **Read repository contents**.
2. Optionally, Settings → Branches: protect `main` and require the **CI / verify** check.

CI (`.github/workflows/ci.yml`) now runs on every push:

1. Secret scan
2. Lint
3. Type-check
4. Unit tests
5. Dependency audit
6. Production build
7. Client-bundle secret scan

## 2. Supabase project

Follow **[Database setup](DATABASE_SETUP.md)**, steps 1–3: create the project, collect its keys, and apply migrations. You will need:

- the **Project URL** and **project ref**,
- the **anon / publishable key** (public),
- the **service_role / secret key** (secret),
- the **database password**,
- a **personal access token** (supabase.com → Account → Access Tokens), used by the migration workflow.

## 3. Database migrations

Pick one option:

- **GitHub Actions (recommended).** Add the secrets from step 6 first, then go to Actions → **Database migrations** → Run workflow. After that, any change to `supabase/migrations/**` on `main` applies automatically.
- **Supabase CLI** from your machine: see [Database setup → Option B](DATABASE_SETUP.md#option-b-supabase-cli).

## 4. Supabase Auth URLs

In Supabase → Authentication → URL Configuration:

| Setting | Value |
|---|---|
| Site URL | `https://<your-app>.vercel.app`, or your custom domain |
| Redirect URLs | `https://<your-app>.vercel.app/auth/callback` (add `http://localhost:3000/auth/callback` for local) |

Without this, confirmation emails link to `localhost`.

## 5. Vercel project and environment variables

1. On vercel.com, choose **Add New… → Project**, import the GitHub repository, and keep the defaults: framework **Next.js**, root `./`, build `next build`. Node.js 22.x is selected from `package.json` `engines`.
2. Before the first deploy, go to **Environment Variables** and add:

   | Name | Value | Environments | Required |
   |---|---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` | Production, Preview, Development | yes |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon / publishable key | Production, Preview, Development | yes |
   | `API_FOOTBALL_DAILY_LIMIT` | `100` (your plan) | Production | no |
   | `SUPABASE_SERVICE_ROLE_KEY` | service_role / secret key, marked **Sensitive** | Production only | only for admin "Run job" buttons |
   | `API_FOOTBALL_KEY` | API-Football key, marked **Sensitive** | Production only | only for admin "Run job" buttons |
   | `FOOTBALL_DATA_PROVIDER` | `api-football` | Production only | only for admin "Run job" buttons |

   - **Leave out the last three** if you prefer the service-role key to live only in GitHub. The site works fully without them; only the dashboard's "Run job" buttons are disabled, and scheduled jobs still run in Actions.
   - **Never add `GOALPREDICT_DATA_SOURCE=fixtures`** in Vercel. Production refuses it.
   - **Never prefix secrets with `NEXT_PUBLIC_`.**
3. **Deploy.** Every push to `main` deploys to production, and other branches get preview URLs.
4. Check the variables locally against the same values with `npm run check:env -- web`, after putting them in `.env.local` and loading them, e.g. `node --env-file=.env.local`.

## 6. GitHub Actions secrets

Go to repository → Settings → Environments → **New environment** `production` (optionally restrict it to `main`), then add:

| Secret | Used by | Value |
|---|---|---|
| `SUPABASE_URL` | Scheduled sync | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Scheduled sync | service_role / secret key |
| `API_FOOTBALL_KEY` | Scheduled sync | API-Football key |
| `SUPABASE_ACCESS_TOKEN` | Database migrations | Supabase personal access token |
| `SUPABASE_DB_PASSWORD` | Database migrations | database password |
| `SUPABASE_PROJECT_REF` | Database migrations | project ref |

Optional **variables** (not secrets): `API_FOOTBALL_DAILY_LIMIT`, `API_FOOTBALL_PER_MINUTE_LIMIT`.

Secrets are passed to the job steps as environment variables, and the scripts never print them.

## 7. First data load

1. In Supabase → Table editor → `leagues`, check `is_active` for the competitions you want. Seeded leagues are active by default; deactivate any you don't need to save API requests.
2. Go to Actions → **Scheduled sync** → Run workflow, and run these in order:
   1. `sync-leagues`
   2. `sync-teams`
   3. `pipeline`
3. Check the step summary for each job: requests used, records written, and any warnings. A `plan_restricted` error means your API plan doesn't cover the current season; see [API setup](API_SETUP.md).

Predictions need history (≥ 40 league matches and ≥ 6 per team in the last 400 days), so `sync-fixtures` alone isn't enough for brand-new data. See [API setup → Historical backfill](API_SETUP.md#4-historical-data).

## 8. Make yourself an administrator

Sign up on the live site (`/register`), confirm the email, then run this in the Supabase SQL editor:

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```

Sign out and in again, then open `/admin`.

## 9. Verify the production website

```bash
npm run verify:deployment -- https://<your-app>.vercel.app
```

It checks:

- public pages return 200,
- no development data is served,
- security headers (CSP, HSTS, …) are present,
- `/admin` redirects to login,
- unknown pages return 404,
- the cron endpoint is closed,
- no secret markers appear in the HTML.

All checks should pass.

Then check by hand:

- [ ] `/` shows today's matches (or "No matches today") and the accuracy tiles.
- [ ] A match page shows probabilities, the score heatmap and "Data freshness".
- [ ] `/admin` (as admin) shows API usage and recent sync runs, with no failures.
- [ ] Actions → Scheduled sync has green runs, and Database migrations has a green run.

## 10. Ongoing

- Pushing to `main` triggers CI, then a Vercel production deploy, then migrations if `supabase/migrations/**` changed.
- Add migrations as new numbered files and never edit applied ones.
- If you change model parameters, the model version changes automatically. Compare versions in `/admin/reports`.
- Keep the repository active (a commit at least every 60 days) so GitHub keeps scheduled workflows enabled.
