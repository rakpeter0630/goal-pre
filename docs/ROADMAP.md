# GoalPredict — Implementation Roadmap

> Status: **Draft for approval** · See [`ARCHITECTURE.md`](./ARCHITECTURE.md), [`DATABASE.md`](./DATABASE.md)

Each phase ends in a deployable state on Vercel (preview → production) and has explicit exit criteria. Estimates assume one full-time engineer.

---

## Phase 0 — Foundations (≈ 3 days)
- Scaffold Next.js (App Router, TS strict, Tailwind, shadcn/ui, pnpm).
- ESLint flat config with layer-boundary rules, Prettier, Vitest, Playwright.
- `env.server.ts` / `env.client.ts` with Zod validation and `server-only`.
- Supabase project + local Supabase CLI; migration `0001`–`0002`.
- CI workflow (typecheck, lint, test, build); Vercel project linked with preview deployments.
- Base layout: header, mobile bottom nav, desktop sidebar, theme tokens.

**Exit:** empty app deployed; CI green; importing a server env var from a client component fails the build.

## Phase 1 — Prediction engine (domain only) (≈ 5 days)
- Poisson pmf (log-space), score matrix, Dixon–Coles τ, normalisation.
- Markets: 1X2, O/U 0.5–4.5, BTTS, double chance, top-N scorelines.
- Rating calculator: time decay, xG blend, shrinkage, promoted-team prior, league-strength scaling.
- Evaluation metrics: Brier, log-loss, RPS, calibration buckets.
- Structured `explanation` builder.
- Property-based tests (fast-check): probabilities sum to 1, symmetry, monotonicity in λ.
- **Backtest harness** (CLI script) over a historical CSV of 3+ seasons to tune ξ, k, ρ.

**Exit:** ≥ 95 % coverage on `src/domain`; backtest RPS beats a "home-win base-rate" baseline and a plain-Poisson baseline on held-out seasons.

## Phase 2 — Data layer & provider integration (≈ 6 days)
- Migrations `0003`–`0008`, RLS, seed data; generated DB types.
- Supabase repositories implementing application ports.
- `FootballDataProvider` port; `ApiFootballProvider`, `FootballDataOrgProvider`, `FixtureFileProvider`.
- Decorators: rate-limited (Redis token bucket), cached, retrying, circuit breaker; `ProviderRegistry` with fallback.
- Ingestion use cases: SyncCompetitions, SyncFixtures, SyncResults, SyncStandings; entity resolution + unmatched queue.
- Cron route handlers + `vercel.json` schedules, advisory locks, `sync_runs` logging.
- Historical backfill job (resumable) for the last 3 seasons.

**Exit:** all launch competitions backfilled; daily sync runs unattended for 72 h with no duplicates; provider quota stays under 70 %.

## Phase 3 — Prediction pipeline (≈ 3 days)
- ComputeRatings, GeneratePredictions, EvaluatePredictions use cases and jobs.
- Immutability trigger, superseding logic, T-60-minute final issue.
- `mv_model_performance` refresh; tag-based revalidation after each job.
- Retro-generate predictions for backfilled seasons (flagged as `backtest` in `inputs_snapshot`, excluded from "live" accuracy).

**Exit:** every upcoming match in enabled competitions has an active prediction; finished matches are evaluated within 30 min of the result.

## Phase 4 — Public site (≈ 7 days)
- Home, competitions, competition detail (fixtures/predictions/standings), match centre, team page, predictions list with filters, results, performance, methodology (MDX).
- Charts (Recharts): 1X2 probability bar, xG comparison, scoreline heatmap, team rating trend, calibration chart, rolling accuracy.
- `"use cache"` + `cacheTag` data access, ISR, `loading`/`error`/`not-found` states.
- SEO: metadata, JSON-LD `SportsEvent`, sitemap, robots, OG images.
- Responsive QA at 360 / 768 / 1024 / 1440 px; Lighthouse ≥ 90 on mobile.

**Exit:** all public routes live; Playwright e2e for key journeys; Core Web Vitals within "good".

## Phase 5 — Admin dashboard (≈ 6 days)
- Supabase Auth (magic link), `profiles` + signup trigger, `proxy.ts` guard, `requireRole`.
- Admin overview KPIs, job runs + manual trigger/backfill, provider quota chart.
- Competition management (enable, provider routing, league parameters).
- Match management (result correction with audit), unmatched-entity resolution.
- Predictions inspector (inputs snapshot, regenerate pre-kickoff, publish/hide).
- Model versions (create from params, activate, compare metrics side by side).
- Users & roles, audit log viewer.
- Inbound rate limiting on auth and admin actions.

**Exit:** non-staff users cannot read staff tables even with a hand-crafted Supabase request (RLS tests); every admin mutation produces an audit row.

## Phase 6 — Hardening & launch (≈ 4 days)
- Security headers/CSP, dependency audit, secret scan in CI.
- Sentry (optional) + alerting on failed jobs (email/webhook from `sync_runs`).
- Load test public pages and `/api/v1`.
- Public read-only `/api/v1` (if D5 approved).
- Runbook: rotating keys, provider outage, re-running backfills, model rollout.
- Production launch.

**Exit:** launch checklist signed off.

---

## Post-launch backlog (v1.x / v2)
- Maximum-likelihood Dixon–Coles fitting (new model version) and A/B comparison.
- Lineup/injury adjustments to λ.
- Live in-play predictions.
- Bookmaker-odds comparison ("value" indicator) — requires an odds-capable provider.
- User accounts with favourite teams and notifications.
- Localisation.

---

## Total estimate
≈ **34 working days** (~7 weeks) to production for one engineer; Phases 1 and 2 can run in parallel with two engineers (~5 weeks).

## What I need from you to start Phase 0
1. Approve or amend decisions **D1–D6** in `ARCHITECTURE.md` §14.
2. Confirm which data provider plan you have (or will buy) — it sets rate-limit constants.
3. Confirm the Supabase project/region and Vercel team to use.
