# API setup (football data, free)

GoalPredict needs **one** external API: [API-Football](https://www.api-football.com/) v3, for fixtures, results and match statistics. Predictions are computed in-house, so there is **no AI or LLM API**, and nothing else to pay for.

The website itself never calls the football API. Only the background jobs do, from GitHub Actions or optionally from the admin dashboard. They store the data in Supabase, and pages read from Supabase.

## 1. Check what the free plan covers

Create an account at dashboard.api-football.com and copy your API key from **Account → My Access**. Then check your quota and season access before configuring anything:

```bash
export API_FOOTBALL_KEY=...   # in your shell only, never in a file you commit

# Plan and remaining requests today
curl -s -H "x-apisports-key: $API_FOOTBALL_KEY" https://v3.football.api-sports.io/status

# Can the plan read the current Premier League season? (replace 2026 with the current season year)
curl -s -H "x-apisports-key: $API_FOOTBALL_KEY" \
  "https://v3.football.api-sports.io/fixtures?league=39&season=2026&next=5"
```

If the response contains `"errors": {"plan": ...}`, your plan can't read that season. Free plans have historically been limited to past seasons. In that case:

- **The site still deploys and works**, but upcoming fixtures and predictions stay empty, and sync logs show `plan_restricted`.
- **Options:** run on historical seasons (backtesting, accuracy analysis), upgrade the API plan, or add an adapter for another free source such as football-data.org. The provider is behind the `FootballDataProvider` interface (`src/application/ports/football-data-provider.ts`), so an adapter can be added without touching anything else.

Each `curl` above uses one request of your daily quota.

## 2. Configure the key

| Where | Name | Value |
|---|---|---|
| GitHub → Environments → `production` → secret | `API_FOOTBALL_KEY` | your key |
| GitHub → Environments → `production` → variable (optional) | `API_FOOTBALL_DAILY_LIMIT` | `100` (free) |
| GitHub → variable (optional) | `API_FOOTBALL_PER_MINUTE_LIMIT` | `10` |
| Vercel (optional, admin "Run job" buttons only) | `API_FOOTBALL_KEY`, `FOOTBALL_DATA_PROVIDER=api-football` | Sensitive, Production only |
| `.env.local` (local job runs) | same names | never committed |

The key is only ever sent as an `x-apisports-key` header from server code. It is never logged, never part of a cache key, and never shipped to the browser. CI checks the built bundle for it.

## 3. Stay within 100 requests/day

The budget is enforced in the database (`consume_api_request`). It is shared by GitHub Actions and the admin dashboard, and corrected from the provider's own remaining-quota header. Days reset at 00:00 UTC.

| Job | When | Requests |
|---|---|---|
| `sync-leagues` | daily | 1 |
| `sync-teams` | Mondays | 1 per active league |
| `sync-fixtures` | every 6 h | 1 per active league |
| `sync-match-details` | every 6 h | 1 per 20 finished matches |
| `generate-predictions`, `reconcile-predictions` | every 6 h | 0 (database only) |

With 11 leagues this is about 55 requests/day. Responses are cached in the `api_cache` table, so repeated runs within the cache window cost nothing. To use fewer requests:

- deactivate leagues you don't need (Admin → Leagues & seasons),
- lower the schedule frequency in `.github/workflows/scheduled-sync.yml`.

When the budget runs out, jobs stop and log `partial`. They resume the next day. Retries count against the budget, and the client retries at most twice.

## 4. Historical data

Predictions need history: ≥ 40 league matches and ≥ 6 per team within 400 days. `sync-fixtures` only covers 3 days back and 14 ahead. To backfill the current season once, use a manual run with a wider window:

```bash
# Local, with production values in .env.local (FOOTBALL_DATA_PROVIDER=api-football). About 1 request per league.
npm run job:local -- sync-fixtures --daysBack=300 --daysAhead=14
```

Then run `sync-match-details` a few times on later days to fetch statistics; it handles 40 matches per run. Statistics are optional, and the model uses goals when xG is missing.

## 5. Without any API key

- **Locally:** `npm run dev:fixtures` runs the full site on simulated data, and `FOOTBALL_DATA_PROVIDER=mock` lets the jobs run against bundled sample data.
- **In production:** the site deploys and serves pages without a key. It just has no football data until jobs run with a key.
- **Mock data is blocked in production:** scheduled jobs refuse to run with the mock provider.
