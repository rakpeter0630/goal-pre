# GoalPredict — Architecture

> Status: **Draft for approval** · Owner: phaythavirak · Last updated: 2026-11-27

Companion documents:
- [`DATABASE.md`](./DATABASE.md) — schema, indexes, RLS, migrations
- [`ROADMAP.md`](./ROADMAP.md) — phased implementation plan

---

## 1. Goals and non-goals

### Goals
1. Predict football matches for the top-5 European leagues, UCL, UEL, UECL and other major competitions with an **in-house, explainable statistical model** (Dixon–Coles-adjusted Poisson).
2. Output per match: **1X2 probabilities, expected goals (λ), full scoreline matrix, most likely exact scores, Over/Under, BTTS**, plus a written match analysis built from model inputs.
3. Keep an **immutable history** of every prediction issued and score it against the actual result (Brier, log-loss, RPS, exact-score hit rate, calibration).
4. Public, SEO-friendly pages + a protected admin dashboard.
5. Swap or combine external data providers without touching business logic.

### Non-goals (v1)
- Betting/odds marketplace, user wallets, or payments.
- Live in-play predictions (architecture leaves room for it; see §11).
- Machine-learning models. The engine is designed so an ML model can be added later as another `PredictionModel` implementation.

---

## 2. High-level system view

```
                    ┌──────────────────────────────────────────────┐
                    │                 Vercel                        │
  Browser ────────► │  Next.js App Router (RSC + Route Handlers)    │
  (public/admin)    │                                               │
                    │  presentation ─► application ─► domain        │
                    │        │              │                       │
                    │        │              ▼                       │
                    │        │        infrastructure                │
                    │        │   ┌──────────┬──────────┬─────────┐  │
                    │        │   │ Supabase │ Provider │  Cache/  │  │
                    │        │   │  repos   │ adapters │ RateLim  │  │
                    │        │   └────┬─────┴────┬─────┴────┬────┘  │
                    │  Vercel Cron ──►│ (sync + predict jobs)│       │
                    └─────────────────┼──────────┼──────────┼──────┘
                                      ▼          ▼          ▼
                              Supabase Postgres  External   Upstash Redis
                              + Supabase Auth    football   (rate limit +
                                                 APIs       hot cache)
```

**Key principle — read path never calls external APIs.**
Public pages read only from Postgres (through Next.js caching). External providers are called exclusively by **background sync jobs** (Vercel Cron → protected route handlers). This makes provider quotas predictable, keeps pages fast, and means a provider outage degrades freshness, not availability.

---

## 3. Clean architecture layers

Dependencies point **inward only**. Inner layers never import outer ones; this is enforced with ESLint `import/no-restricted-paths` (or `eslint-plugin-boundaries`).

| Layer | Folder | Contains | May import |
|---|---|---|---|
| **Domain** | `src/domain` | Entities, value objects, the prediction engine (pure math), domain errors | nothing (no React, no Supabase, no `fetch`) |
| **Application** | `src/application` | Use cases, **ports** (interfaces) for repositories / providers / cache / clock, DTOs | `domain` |
| **Infrastructure** | `src/infrastructure` | Supabase repositories, provider adapters, Redis cache, rate limiter, logger | `application`, `domain` |
| **Presentation** | `src/app`, `src/components`, `src/features/*/ui` | Pages, layouts, server actions, route handlers, UI components | `application` (via the composition root), `domain` types |
| **Composition root** | `src/server/container.ts` | Wires ports to adapters (manual DI) | everything — the only place that does |

### Why manual DI instead of a container library
A single `createContainer()` factory, called per request in server code, is enough. It keeps the bundle small, is trivially testable (pass fakes), and avoids decorator/reflection metadata which fights strict TS + RSC.

```ts
// src/server/container.ts (sketch)
import 'server-only';

export function createContainer(deps = defaultDeps()) {
  const matchRepo = new SupabaseMatchRepository(deps.db);
  const predictionRepo = new SupabasePredictionRepository(deps.db);
  const provider = new ProviderRegistry(deps.providers, deps.rateLimiter, deps.cache);

  return {
    getMatchPrediction: new GetMatchPrediction(matchRepo, predictionRepo),
    generatePredictions: new GeneratePredictions(matchRepo, predictionRepo, new DixonColesModel(), deps.clock),
    syncFixtures: new SyncFixtures(provider, matchRepo, deps.logger),
    evaluatePredictions: new EvaluatePredictions(predictionRepo, matchRepo),
    // ...
  };
}
```

### Feature modules
Within each layer, code is grouped by **bounded context** rather than by technical type:

- `competitions` — competitions, seasons, standings
- `teams` — teams, squads, aliases
- `matches` — fixtures, results, match stats
- `predictions` — engine, ratings, prediction issuance, evaluation
- `ingestion` — provider sync, mapping, job runs
- `admin` — users, audit, configuration

---

## 4. External data provider abstraction

### 4.1 Port

```ts
// src/application/ports/football-data-provider.ts
export interface FootballDataProvider {
  readonly id: ProviderId;                 // 'api-football' | 'football-data-org' | ...
  readonly capabilities: ProviderCapabilities; // which competitions, xG?, lineups?, odds?

  getCompetitions(): Promise<ProviderCompetition[]>;
  getSeasonTeams(ref: ProviderSeasonRef): Promise<ProviderTeam[]>;
  getFixtures(ref: ProviderSeasonRef, range?: DateRange): Promise<ProviderFixture[]>;
  getFixture(externalId: string): Promise<ProviderFixture | null>;
  getStandings(ref: ProviderSeasonRef): Promise<ProviderStanding[]>;
  getMatchStatistics?(externalId: string): Promise<ProviderMatchStats | null>; // optional capability
}
```

Provider-specific JSON is parsed with **Zod** at the adapter boundary, then mapped to provider-neutral DTOs (`ProviderFixture`, …). Nothing outside `src/infrastructure/providers/<name>` knows a provider's wire format.

### 4.2 Adapters (initial)
| Adapter | Use | Notes |
|---|---|---|
| `ApiFootballProvider` (api-sports.io) | **Primary** | Broadest coverage (UEL, UECL, domestic cups), fixture statistics, lineups. Paid tier recommended for production volume. |
| `FootballDataOrgProvider` | Secondary / fallback | Good free tier for top leagues + UCL; limited coverage of UEL/UECL and stats. |
| `FixtureFileProvider` | Tests & local dev | Reads recorded JSON fixtures; no network. |

### 4.3 Provider registry and ID mapping
- `ProviderRegistry` implements the same port and routes each call to the best provider for that competition (configured in `provider_competition_config`), with ordered **fallback** on failure.
- Every canonical entity (competition, season, team, match) has a row in `external_ids (entity_type, entity_id, provider, external_id)`. Adapters return external IDs; the ingestion use case resolves/creates canonical entities. This lets two providers describe the same match without duplicates.
- Team-name reconciliation (e.g. "Man Utd" vs "Manchester United") uses `team_aliases` + an admin "unmatched entities" review queue — never silent fuzzy merges.

### 4.4 Resilience wrapper (decorator chain)
Each adapter is wrapped:

```
RateLimitedProvider → CachedProvider → RetryingProvider(exp. backoff + jitter, 429-aware)
  → CircuitBreakerProvider → ConcreteAdapter
```

All four are generic decorators over `FootballDataProvider`, so they're written once and tested in isolation.

---

## 5. Prediction engine

Lives entirely in `src/domain/predictions/engine` — **pure, deterministic, no I/O**, 100 % unit-testable.

### 5.1 Model: Dixon–Coles-adjusted Poisson

For a match *home i* vs *away j*:

```
λ_home = μ_home(league) × attack_i × defence_j × homeAdv
λ_away = μ_away(league) × attack_j × defence_i
P(X = x, Y = y) = τ(x, y; λ_home, λ_away, ρ) × Pois(x; λ_home) × Pois(y; λ_away)
```

- `μ_home`, `μ_away` — league-average goals for home/away sides.
- `attack`, `defence` — team strength ratios (1.0 = league average).
- `τ` — Dixon–Coles low-score correction for 0-0, 1-0, 0-1, 1-1 (fixes plain Poisson's under-estimate of draws). `ρ` is fitted per league.
- λ_home / λ_away **are** the model's expected goals output.

### 5.2 Estimating team strengths (`RatingCalculator`)
1. Take each team's matches in a rolling window (default: last 38 league matches + current-season cups).
2. **Time-decay weighting** `w = exp(-ξ · daysAgo)` (ξ ≈ 0.0065 → half-life ≈ 106 days; configurable per model version).
3. Optional **xG blending**: `goalsSignal = α · goals + (1-α) · xG` when the provider supplies shot-based xG (α configurable, default 0.5 when available, 1.0 otherwise).
4. **Bayesian shrinkage** toward 1.0 for small samples (promoted teams, early season): `strength = (n·raw + k·1.0)/(n + k)`.
5. Promoted teams get a prior below 1.0 derived from historical promoted-team performance.
6. **Cross-competition matches (UCL/UEL)**: each league has a `league_strength` coefficient (seeded from UEFA coefficients, refined from inter-league results). Team strengths are multiplied by it so a Ligue 1 side vs a Premier League side is comparable.
7. Ratings are computed by a job and stored as dated snapshots in `team_ratings`, so every prediction can be reproduced.

v1 uses the closed-form weighted-average approach above (fast, explainable). v2 can switch to full maximum-likelihood fitting of the Dixon–Coles model — it would be a new `ModelVersion`, not a code rewrite.

### 5.3 Outputs (`PredictionResult` value object)
From the scoreline matrix (0..10 × 0..10, residual mass normalised):
- `pHome`, `pDraw`, `pAway` (sum to 1 within 1e-9)
- `xgHome`, `xgAway`
- `topScorelines`: top-N `{home, away, p}`; `mostLikelyScore`
- `overUnder` for 0.5…4.5, `btts`, clean-sheet probabilities, double chance, Asian-handicap-ready goal-difference distribution
- `confidence` — derived from sample size + entropy of 1X2
- `explanation` — structured facts (form, strength deltas, home advantage contribution) that the UI renders as the "match analysis" text. No LLM required; text is templated from facts.

### 5.4 Model versioning and reproducibility
- `PredictionModel` interface: `predict(input: MatchModelInput): PredictionResult`.
- Each prediction row stores `model_version_id`, the **input snapshot** (ratings, λs, parameters) as JSONB, and `issued_at`.
- Predictions are **immutable** after kickoff. Re-runs before kickoff create a new row and mark the old one `superseded`; the evaluation uses the last prediction issued before kickoff.

### 5.5 Evaluation
`EvaluatePredictions` runs after results are ingested:
- Brier score (multi-class), log-loss, Ranked Probability Score (best for ordered 1X2)
- 1X2 hit rate, exact-score hit rate, xG MAE
- Calibration buckets (predicted vs observed frequency)
- Aggregated per competition / season / model version → `/performance` page and admin charts (Recharts).

---

## 6. Data flow and scheduling

| Job (Vercel Cron → `/api/cron/*`) | Schedule (UTC) | Does |
|---|---|---|
| `sync-reference` | daily 03:00 | competitions, seasons, teams |
| `sync-fixtures` | every 6 h | fixtures for next 14 days, kickoff changes, postponements |
| `sync-results` | every 15 min on matchdays, hourly otherwise | finished matches, scores, stats |
| `compute-ratings` | after results sync (chained) | recompute `team_ratings` snapshots |
| `generate-predictions` | every 6 h + T-60 min before kickoff | predictions for upcoming matches |
| `evaluate-predictions` | chained after results | score finished predictions, refresh aggregates |

- Cron handlers verify `Authorization: Bearer ${CRON_SECRET}`.
- Each run writes a `sync_runs` row (status, counts, duration, error), surfaced in admin.
- Jobs are **idempotent** (upserts keyed by external IDs) and **chunked** to fit Vercel function limits; long backfills run as resumable jobs with a cursor stored in `sync_runs`.
- A Postgres advisory lock (`pg_try_advisory_lock`) prevents overlapping runs of the same job.
- After a job writes data it calls `revalidateTag()` for affected tags (e.g. `match:<id>`, `competition:<slug>`).

---

## 7. Caching strategy

| Layer | Mechanism | TTL / invalidation |
|---|---|---|
| Outbound provider responses | `CachedProvider` → Upstash Redis | reference data 24 h, fixtures 1 h, live/finished 2 min |
| Server data reads | Next.js data cache (`"use cache"` + `cacheTag` / `cacheLife`) | tag-based invalidation from jobs; safety `cacheLife` of minutes–hours |
| Pages | Static/ISR for competition, team, methodology pages; dynamic only where personalised (admin) | `revalidateTag` on data change |
| CDN | Vercel Edge cache for public JSON route handlers (`Cache-Control: s-maxage, stale-while-revalidate`) | short `s-maxage` + SWR |
| Postgres | Materialised views for standings & performance aggregates | `REFRESH MATERIALIZED VIEW CONCURRENTLY` in jobs |

Cache keys are built by one helper (`cacheKeys.ts`) so tags and keys never drift.

---

## 8. Rate limiting

**Outbound (protect provider quota):**
- Distributed **token bucket per provider** in Redis (per-minute burst + per-day quota), since serverless instances don't share memory.
- `api_usage` table records daily calls per provider for the admin quota chart; the limiter refuses non-critical calls when ≥ 90 % of the daily quota is used (results sync is prioritised over reference sync).
- Respect provider `Retry-After` / remaining-quota headers.

**Inbound (protect our app):**
- `@upstash/ratelimit` sliding window in `proxy.ts` (Next.js 16's renamed middleware) for `/api/*` and auth endpoints: e.g. 60 req/min/IP public API, 5 req/min/IP login.
- Server actions in admin are additionally limited per user ID.

> If you prefer not to add Upstash, a Postgres-backed limiter (`rate_limit_buckets` table + `SECURITY DEFINER` function) works with higher latency. Recommendation: Upstash (free tier, available via Vercel Marketplace).

---

## 9. Security

- **Secrets** live only in Vercel env vars, read through a Zod-validated `src/config/env.server.ts` that imports `server-only`. Any accidental import from a client component fails the build.
- Only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are public. The **service-role key and provider API keys are never prefixed `NEXT_PUBLIC_`** and are only used in infrastructure code.
- **Auth:** Supabase Auth (email + magic link / OAuth) via `@supabase/ssr` cookies. Admin access = `profiles.role in ('admin','editor')`.
- **Defence in depth for admin:** (1) `proxy.ts` redirects unauthenticated users away from `/admin`, (2) every admin layout/server action calls `requireRole()`, (3) Postgres **RLS** enforces the same rules — the UI check is never the only check.
- Public tables: RLS allows `select` to `anon`; writes only via service role (jobs) or admin role.
- `audit_logs` records every admin mutation (who, what, before/after).
- Security headers (CSP, HSTS, frame-ancestors) set in `next.config.ts`.
- Input validation with Zod on every route handler & server action.

### Environment variables

```
# public
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
NEXT_PUBLIC_SITE_URL=

# server only
SUPABASE_SERVICE_ROLE_KEY=
API_FOOTBALL_KEY=
FOOTBALL_DATA_ORG_KEY=
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
CRON_SECRET=
LOG_LEVEL=info
```

---

## 10. Presentation layer

### 10.1 Route map

**Public** (`src/app/(public)`)
| Route | Purpose | Rendering |
|---|---|---|
| `/` | Today's / upcoming featured predictions, top-confidence picks, recent accuracy | ISR, tag-revalidated |
| `/competitions` | All supported competitions | static |
| `/competitions/[slug]` | Fixtures, predictions, standings, model accuracy for that competition | ISR |
| `/competitions/[slug]/[season]` | Historical season view | static |
| `/matches/[id]/[slug]` | Match centre: 1X2 bars, xG, score heatmap, top scorelines, O/U, BTTS, analysis, actual result vs prediction | ISR |
| `/teams/[slug]` | Ratings trend, form, upcoming predictions | ISR |
| `/predictions` | Filterable list (date, competition, confidence) | dynamic with cached data |
| `/results` | Past predictions vs outcomes | ISR |
| `/performance` | Accuracy dashboards (Brier, RPS, calibration chart) | ISR |
| `/methodology` | How the model works | static (MDX) |

**Admin** (`src/app/(admin)/admin`, protected)
| Route | Purpose |
|---|---|
| `/admin` | KPIs: jobs health, provider quota, prediction counts, accuracy trend |
| `/admin/sync` | Job runs log, manual trigger, backfill |
| `/admin/competitions` | Enable/disable competitions, provider routing, league parameters (μ, ρ, home advantage) |
| `/admin/matches` | Search, manual result correction, unmatched entity queue |
| `/admin/predictions` | Inspect inputs snapshot, re-generate (pre-kickoff), publish/hide |
| `/admin/models` | Model versions & parameters, activate, compare performance |
| `/admin/users` | Roles |
| `/admin/audit` | Audit log |

### 10.2 UI conventions
- **Server Components by default**; client components only for interactivity (filters, charts, tabs). Charts (Recharts) live in `components/charts/*` as client components receiving plain serialisable props.
- Data fetching happens in server components via use cases → DTOs. Components never call Supabase directly.
- Mutations via **Server Actions** in `features/*/actions.ts`, each: validate (Zod) → authorise → call use case → `revalidateTag`.
- shadcn/ui for primitives; a small design-token layer in Tailwind (`--color-home`, `--color-draw`, `--color-away`) keeps 1X2 colours consistent across charts.
- Mobile-first: bottom tab nav on mobile, sidebar on ≥ `lg`; match centre cards stack vertically; tables become card lists below `md`. Score heatmap collapses to top-scorelines list on small screens.
- Loading/error states via `loading.tsx` / `error.tsx` + skeletons; `not-found.tsx` per segment.
- Accessibility: colour is never the only signal for 1X2 (labels + percentages), keyboard-navigable filters.

---

## 11. Cross-cutting concerns

- **Errors:** domain errors are typed (`Result<T, E>` for expected failures in use cases; exceptions only for bugs). Route handlers map errors to HTTP status in one place.
- **Logging/observability:** structured JSON logger (`pino`-compatible) with request/job IDs; Vercel Logs + optional Sentry. Job metrics in `sync_runs`.
- **Time:** all timestamps `timestamptz` in UTC; displayed in the user's timezone client-side. `Clock` port for testability.
- **i18n-ready:** strings isolated; not translated in v1.
- **SEO:** `generateMetadata` per page, JSON-LD `SportsEvent` on match pages, sitemap from DB.
- **Extensibility:** live predictions (in-play Poisson with remaining-time λ scaling) can be added as a new model + a faster results job; no architectural change.
- **Responsible use:** site footer disclaimer — predictions are statistical estimates, not betting advice.

---

## 12. Folder structure

```
goal-predict/
├── .github/workflows/ci.yml          # typecheck, lint, test, build
├── docs/                             # this documentation
├── supabase/
│   ├── config.toml
│   ├── migrations/                   # timestamped SQL migrations (source of truth)
│   └── seed.sql                      # competitions, league params, admin bootstrap
├── public/
├── src/
│   ├── app/
│   │   ├── (public)/
│   │   │   ├── layout.tsx
│   │   │   ├── page.tsx
│   │   │   ├── competitions/[slug]/(page.tsx | [season]/page.tsx)
│   │   │   ├── matches/[id]/[slug]/page.tsx
│   │   │   ├── teams/[slug]/page.tsx
│   │   │   ├── predictions/page.tsx
│   │   │   ├── results/page.tsx
│   │   │   ├── performance/page.tsx
│   │   │   └── methodology/page.mdx
│   │   ├── (auth)/login/page.tsx
│   │   ├── (admin)/admin/
│   │   │   ├── layout.tsx            # requireRole('admin' | 'editor')
│   │   │   ├── page.tsx
│   │   │   ├── sync/ competitions/ matches/ predictions/ models/ users/ audit/
│   │   ├── api/
│   │   │   ├── cron/[job]/route.ts   # CRON_SECRET protected
│   │   │   └── v1/                   # public read-only JSON API (rate limited)
│   │   ├── sitemap.ts
│   │   ├── robots.ts
│   │   └── layout.tsx
│   │
│   ├── domain/                       # PURE — no framework imports
│   │   ├── shared/                   # Result, Brand types, errors, Probability VO
│   │   ├── competitions/             # Competition, Season entities
│   │   ├── teams/
│   │   ├── matches/                  # Match, Score, MatchStatus
│   │   └── predictions/
│   │       ├── engine/
│   │       │   ├── poisson.ts        # pmf, log-space helpers
│   │       │   ├── dixon-coles.ts    # τ correction
│   │       │   ├── score-matrix.ts
│   │       │   ├── markets.ts        # 1X2, O/U, BTTS from matrix
│   │       │   ├── ratings.ts        # time decay, shrinkage, xG blend
│   │       │   └── explain.ts        # structured analysis facts
│   │       ├── evaluation/           # brier, logLoss, rps, calibration
│   │       ├── prediction-model.ts   # interface
│   │       └── dixon-coles-model.ts  # implementation
│   │
│   ├── application/
│   │   ├── ports/                    # repositories, FootballDataProvider, Cache, RateLimiter, Clock, Logger
│   │   ├── dto/
│   │   └── use-cases/
│   │       ├── ingestion/            # SyncCompetitions, SyncFixtures, SyncResults
│   │       ├── predictions/          # ComputeRatings, GeneratePredictions, EvaluatePredictions
│   │       ├── queries/              # GetMatchCentre, ListPredictions, GetPerformance
│   │       └── admin/                # UpdateLeagueParams, CorrectResult, ResolveMapping
│   │
│   ├── infrastructure/
│   │   ├── supabase/
│   │   │   ├── clients.ts            # server (cookie) / service-role / browser clients
│   │   │   ├── database.types.ts     # generated by `supabase gen types`
│   │   │   └── repositories/         # Supabase*Repository implements ports
│   │   ├── providers/
│   │   │   ├── api-football/         # client.ts, schemas.ts (Zod), mapper.ts, adapter.ts
│   │   │   ├── football-data-org/
│   │   │   ├── fixture-file/
│   │   │   ├── decorators/           # rate-limited, cached, retrying, circuit-breaker
│   │   │   └── registry.ts
│   │   ├── cache/redis-cache.ts
│   │   ├── rate-limit/               # token-bucket.ts, inbound.ts
│   │   └── logging/logger.ts
│   │
│   ├── server/
│   │   ├── container.ts              # composition root
│   │   ├── auth.ts                   # getSession, requireRole
│   │   └── cron.ts                   # verifyCronRequest, withJobRun
│   │
│   ├── features/                     # UI-facing slices
│   │   ├── match-centre/  (ui/, actions.ts, view-models.ts)
│   │   ├── predictions-list/
│   │   ├── performance/
│   │   └── admin-*/
│   │
│   ├── components/
│   │   ├── ui/                       # shadcn/ui generated
│   │   ├── charts/                   # Recharts wrappers (client)
│   │   ├── layout/                   # header, mobile nav, sidebar
│   │   └── common/                   # TeamBadge, ProbabilityBar, ConfidencePill
│   │
│   ├── config/
│   │   ├── env.server.ts             # Zod-validated, 'server-only'
│   │   ├── env.client.ts
│   │   └── competitions.ts           # supported competition catalogue
│   ├── lib/                          # tiny framework-agnostic utils (cn, dates, cacheKeys)
│   └── proxy.ts                      # auth redirect + inbound rate limit
│
├── tests/
│   ├── unit/                         # domain engine (Vitest)
│   ├── integration/                  # repositories against local Supabase, adapters w/ recorded JSON
│   ├── fixtures/                     # recorded provider responses
│   └── e2e/                          # Playwright: public pages, admin auth
├── .env.example
├── eslint.config.mjs                 # incl. layer boundary rules
├── next.config.ts
├── tsconfig.json                     # strict + noUncheckedIndexedAccess + exactOptionalPropertyTypes
├── vercel.json                       # cron definitions
└── package.json
```

---

## 13. Tooling and quality gates

- TypeScript: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`.
- ESLint (flat config) + `typescript-eslint` strict-type-checked + boundary rules; Prettier.
- Vitest for unit/integration (engine target ≥ 95 % coverage), Playwright for e2e.
- `supabase gen types` in CI to detect schema drift.
- CI on every PR: typecheck → lint → unit → integration (Supabase local in Docker) → build. Vercel preview deployments per PR.
- Package manager: pnpm.

---

## 14. Key decisions needing your approval

| # | Decision | Recommendation |
|---|---|---|
| D1 | Primary data provider | **API-Football** (paid plan) for coverage incl. UEL/UECL and stats; football-data.org as fallback |
| D2 | Distributed cache/rate-limit store | **Upstash Redis** via Vercel Marketplace |
| D3 | Model v1 | Dixon–Coles Poisson with time-decayed weighted strengths (MLE fitting in v2) |
| D4 | Admin auth | Supabase Auth, email magic link + role in `profiles` |
| D5 | Public JSON API | Read-only `/api/v1`, rate-limited — include in v1 or defer? |
| D6 | Competitions at launch | EPL, La Liga, Bundesliga, Serie A, Ligue 1, UCL, UEL, UECL, Championship, Eredivisie, Primeira Liga (expandable via config) |
