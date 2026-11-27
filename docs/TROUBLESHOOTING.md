# Troubleshooting

Find the symptom, then check the causes in order. Useful tools:

- `npm run verify:deployment -- <url>`
- Vercel → Project → Logs
- GitHub → Actions → run → step summary
- the `api_sync_logs` table, or `/admin`

## Build and local development

| Symptom | Cause | Fix |
|---|---|---|
| `require() of ES Module … not supported` or `jt.default is not a constructor` during build | Node.js older than 22.12 | `nvm install 22 && nvm use 22`. On Apple Silicon, prefer the arm64 build of Node: run `node -p process.arch`, which should print `arm64`. |
| `Cannot find native binding` (Vitest / rolldown) | Dependencies installed with an old Node, so npm skipped native packages | Under Node ≥ 22.12: `rm -rf node_modules && npm ci` |
| Warning `Next.js … would include your home directory` | A `package-lock.json` exists higher up, e.g. in `~` | Already handled by `turbopack.root` in `next.config.ts`. Removing the stray lockfile also silences it. |
| `npm run lint` fails | A rule violation (zero warnings allowed) | Run `npx eslint . --fix` for auto-fixable issues; fix the rest. Don't add disables without a written reason. |
| `npm run job …` fails with `This module cannot be imported from a Client Component` | Ran a server script without the `react-server` condition | Use `npm run job -- <job>`, which passes `--conditions=react-server`. |
| `check:secrets` flags a test fixture | A dummy value looks like a real key | Use an obviously fake value, or add `check-secrets: allow` on that line after reviewing it. |

## Website

| Symptom | Cause | Fix |
|---|---|---|
| Every page is slow (seconds), then errors | Supabase project paused (Free plan, ~7 days inactive), or a wrong URL | Supabase dashboard → **Restore project**. Check `NEXT_PUBLIC_SUPABASE_URL` in Vercel. Make sure the scheduled sync is running; it keeps the project active. |
| `Invalid web environment: NEXT_PUBLIC_SUPABASE_URL …` in Vercel logs | Missing public variables | Add both `NEXT_PUBLIC_SUPABASE_*` variables for all environments, then **redeploy**. Variables only apply to new deployments. |
| `development fixtures are not allowed in production` | `GOALPREDICT_DATA_SOURCE=fixtures` set in Vercel | Remove it. |
| Site loads but shows no matches | No data synced yet | Run `sync-leagues`, then `sync-teams`, then `pipeline` from Actions ([deployment step 7](DEPLOYMENT.md#7-first-data-load)). |
| Some fixtures missing from public pages | Fixture hidden by an admin, the league is inactive, or the league's auto-publish is off | Admin → Fixtures → **Publish**. Admin → Leagues → Active / Auto-publish. |
| Fixtures shown but "No published prediction" | Not enough history (≥ 40 league matches and ≥ 6 per team), a newly promoted team, or the next run hasn't happened yet | Backfill history ([API setup §4](API_SETUP.md#4-historical-data)), then run `generate-predictions`. Admin → Overview lists fixtures without a prediction. |
| Browser console shows `Content-Security-Policy` violations | A new external resource was added | Add the host to the relevant directive in `next.config.ts`. Keep `default-src 'self'`. |

## Authentication and admin

| Symptom | Cause | Fix |
|---|---|---|
| Confirmation email links to `localhost` | Supabase Site URL not set | Authentication → URL Configuration: set the Site URL and add `/auth/callback` to Redirect URLs. |
| `/login?error=confirmation` after clicking the email | Link expired or already used, or the redirect URL isn't allowed | Request a new link. Check the redirect URL list. |
| Confirmation emails don't arrive | Built-in email sender rate limit (Free plan) | Configure custom SMTP in Supabase. For testing, confirm the user under Authentication → Users. |
| `/admin` bounces to `/?error=forbidden` | Account isn't an admin | Run the SQL in [database setup §5](DATABASE_SETUP.md#5-first-administrator), then sign out and in again. |
| Admin "Run job" shows "Running jobs from the dashboard needs SUPABASE_SERVICE_ROLE_KEY…" | Optional server variables not set in Vercel | Expected if you keep keys only in GitHub. Run jobs from Actions instead, or add the variables ([deployment step 5](DEPLOYMENT.md#5-vercel-project-and-environment-variables)). |
| Admin job button "already running" | Another run holds the job lock (scheduled or another admin) | Wait for it to finish. Locks expire after 15 minutes if a run crashed. |

## Scheduled sync (GitHub Actions)

| Symptom | Cause | Fix |
|---|---|---|
| `Invalid server environment: …` (exit 2) | Missing or misnamed secret | Secrets must be in the **`production` environment** (not only repository secrets) and named exactly as in [deployment step 6](DEPLOYMENT.md#6-github-actions-secrets). |
| `quota_exhausted` / run marked partial | Daily request budget used up | Normal on busy days; it resumes after 00:00 UTC. Reduce active leagues or schedule frequency ([API setup §3](API_SETUP.md#3-stay-within-100-requestsday)). |
| `plan_restricted` | API plan can't read this season or endpoint | See [API setup §1](API_SETUP.md#1-check-what-the-free-plan-covers). |
| `auth` error from API-Football | Wrong or expired API key | Update the `API_FOOTBALL_KEY` secret. |
| Notice "skipped: another run holds the lock" | Overlap with an admin-triggered run | Harmless. The next scheduled run catches up. |
| Scheduled runs stopped appearing | GitHub disables schedules after 60 days without activity (public repos) | Actions → Scheduled sync → **Enable workflow**, and push a commit occasionally. |
| A run failed half-way | Network or database hiccup | **Re-run failed jobs**. Every job is idempotent, so re-running is safe. |

## Database migrations workflow

| Symptom | Cause | Fix |
|---|---|---|
| `Missing secret …` | Migration secrets not configured | Add `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` and `SUPABASE_PROJECT_REF` to the `production` environment. |
| `password authentication failed` | Wrong database password | Reset it in Supabase → Project Settings → Database, then update the secret. |
| Migration says it applied but tables are missing in production | Ran `supabase db push` locally **without `--remote`**: CLI 3.x targets the local DB by default | Use `db push --remote --yes`, or the workflow. |
| CLI tries to re-run migrations you applied via the SQL editor | Migration history is empty | `npx supabase@3.4.0 migration repair --remote --status applied <version>` for each applied file. |
| A migration fails part-way | SQL error in a new migration | The CLI stops at the failing file and later files are not applied. Check what the failing file changed, then fix the SQL in a **new** migration file, never by editing an applied one, and re-run. |
