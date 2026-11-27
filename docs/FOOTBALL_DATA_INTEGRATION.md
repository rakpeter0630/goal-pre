# Football data integration

> Status: **Implemented**. Provider: API-Football v3, plus a mock for local development.

## Layers

```
domain/football/models.ts                    provider-neutral models (null = not supplied)
application/ports/football-data-provider.ts  FootballDataProvider interface
application/ports/{cache,request-budget,football-data-repository,sync-log-repository}.ts
application/ingestion/
  football-sync-service.ts                   sync jobs (one api_sync_logs row per run)
  sync-runner.ts                             opens/closes the sync log, counts, outcome
infrastructure/providers/api-football/
  client.ts                                  HTTP, cache → budget → timeout → retry → error classification
  schemas.ts                                 Zod schemas for raw responses (lenient)
  normalize.ts                               raw → domain models (pure functions)
  provider.ts                                ApiFootballProvider implements FootballDataProvider
infrastructure/providers/mock/               MockFootballDataProvider (same client & normalisers, fake transport)
infrastructure/cache/                        MemoryCache, SupabaseCache (api_cache), LayeredCache
infrastructure/rate-limit/                   SupabaseRequestBudget (atomic SQL), MemoryRequestBudget
infrastructure/supabase/                     service-role client, repositories
server/football/container.ts                 composition root (server-only)
server/football/cron-handler.ts              Vercel Cron entry point logic
app/api/cron/football-sync/route.ts          GET ?job=<name>
```

The API key is read in exactly one place, `config/env.server.ts`, which imports `server-only`. Every module that can reach a provider or the service-role key does the same. Importing any of them into a client component fails the build. React components read football data from the database through server-side queries and never call a provider.

## Provider methods

| Method | API-Football call | Requests |
|---|---|---|
| `getLeagues({externalIds})` | `/leagues?id=` for one league, `/leagues` (filtered locally) for several | 1 |
| `getTeams(season)` | `/teams?league&season` | 1 |
| `getFixtures`, `getUpcomingFixtures`, `getCompletedFixtures` | `/fixtures?league&season&from&to[&status]` | 1 |
| `getFixtureDetails(ids)` | `/fixtures?ids=a-b-c` (fixture + statistics + lineups) | ⌈ids / 20⌉ |
| `getMatchStatistics(id)` | as above | 1 |
| `getStandings(season)` | `/standings` | 1 |
| `getInjuries(fixture or season)` | `/injuries` (paginated, at most 5 pages) | 1+ |
| `getLineups(id)` | `/fixtures/lineups` | 1 |

Standings, injuries, lineups and statistics return `Availability<T>`. When the plan or competition doesn't provide the data, the result is `{ available: false, reason: 'plan_restricted' | 'not_covered' }` instead of an error.

## Data rules

- Missing values are `null`. Statistics such as `"58%"` and `"1.84"` are parsed; anything non-numeric, negative, or a percentage over 100 becomes `null`. A missing statistic is never stored as 0.
- `MatchResult.regulationTime` is the 90-minute score that predictions are evaluated against. Extra time (cumulative) and penalties are stored separately. If the 90-minute score of an extra-time match isn't supplied, the result is `null` rather than estimated.
- Items that fail validation are **skipped and reported**: they count towards `records_failed` and appear in `error_details.skipped`. The rest of the batch is still processed.

## Request budget (100 requests/day)

- `consume_api_request()` (migration 0008) reserves each request atomically in Postgres, so every serverless instance shares one counter. Days reset at 00:00 UTC.
- The provider's `x-ratelimit-requests-remaining` header raises our counter when requests were made elsewhere (for example from the provider's dashboard).
- Each request has a priority, and each priority can use a share of the daily limit:

  | Priority | Share | Used by |
  |---|---|---|
  | `critical` | 100 % | fixtures and results |
  | `normal` | 85 % | match details |
  | `low` | 60 % | leagues, teams, standings, injuries, lineups |

- When the daily budget is exhausted, the job stops calling the provider and the run is logged as `partial`.
- Retries happen only for network errors, timeouts, 5xx responses and per-minute limits, with at most 3 attempts. Every attempt counts against the budget.

Estimated daily use with 11 leagues and the schedule in `vercel.json`:

| Job | Schedule | Requests/day |
|---|---|---|
| sync-leagues | daily | 1 |
| sync-teams | weekly | ~1.6 |
| sync-fixtures | every 6 h | 44 |
| sync-match-details | every 6 h | ~4–8 |
| **Total** | | **~55** |

That leaves headroom for retries and admin-triggered runs.

## Caching

The client caches raw responses, keyed by endpoint and sorted parameters. Keys never contain the API key. There are two tiers: per-instance memory (60 s) in front of the shared `api_cache` table.

| Data | TTL |
|---|---|
| leagues, teams | 24 h |
| standings, injuries | 6 h |
| fixtures, fixture details | 30 min |
| lineups | 15 min |

Error responses are never cached. A cache outage falls back to a live request.

## Running it

```bash
nvm use 22
npm install
npm run typecheck
npm test

# trigger a job locally (once the Next.js app is scaffolded, Phase 0)
curl -H "Authorization: Bearer $CRON_SECRET" "http://localhost:3000/api/cron/football-sync?job=sync-fixtures"
```

Jobs run in this order the first time: `sync-leagues` → `sync-teams` → `sync-fixtures` → `sync-match-details`.

## Known limitations and things to verify

- **Free plan season access.** API-Football's free plan has historically been limited to a few past seasons. If the current season is outside your plan, calls fail with `plan_restricted` and the sync log shows it. Check what your plan covers before relying on it.
- **Vercel Hobby** allows cron jobs at most once a day. The 6-hourly schedules in `vercel.json` need the Pro plan. On Hobby, change them to daily schedules.
- **Extra-time semantics.** The normaliser assumes `score.fulltime` is the 90-minute score and `score.extratime` contains goals scored in extra time only, as API-Football documents. Check this against a real AET or penalties payload.
- **Not stored yet.** Standings, injuries and lineups can be fetched but have no tables yet. They need a migration when the match centre is built.
- **Untested against a real database.** The Supabase repositories type-check against hand-written DB types, but they haven't run against a real Supabase instance. Regenerate the types with `supabase gen types` once a project is linked.
