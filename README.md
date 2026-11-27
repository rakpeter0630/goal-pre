# GoalPredict

Statistical football predictions with transparent accuracy tracking. Expected goals, 1X2 probabilities, exact scores, Over/Under and BTTS come from an in-house Poisson model. Every prediction is published before kick-off and scored against the final result afterwards.

- **No AI API.** Predictions are pure statistics computed in TypeScript (`src/domain/predictions`). No language model is involved anywhere.
- **Runs entirely on free tiers:**
  - [Vercel Hobby](https://vercel.com/pricing): website
  - [Supabase Free](https://supabase.com/pricing): Postgres and Auth
  - [GitHub Actions](https://docs.github.com/billing/managing-billing-for-github-actions): scheduled sync
  - [API-Football free plan](https://www.api-football.com/pricing): 100 requests/day

## Features

| Area | What you get |
|---|---|
| Public site | Dashboard, today's/upcoming fixtures, league tables, team pages, match analysis (1X2, xG, score heatmap, form, head-to-head, factor-by-factor explanation, data freshness), prediction history, accuracy and calibration |
| Admin | API usage and sync failures, run any job, manage leagues and seasons, publish or hide fixtures, full prediction history, performance by league and model version |
| Background jobs | Fixtures and results, team statistics, prediction generation and reconciliation. Idempotent, locked, and kept within the API budget |

## Tech stack

Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind CSS 4 · shadcn-style UI · Recharts · Supabase (Postgres + Auth + RLS) · Vitest · GitHub Actions.

## Quick start (local, no accounts needed)

Requires **Node.js 22.12 or newer**, e.g. `nvm install 22`.

```bash
npm ci
npm run dev:fixtures     # http://localhost:3000, simulated data + the real prediction engine
```

`dev:fixtures` uses a simulated league and is refused in production. To use real data, follow the [deployment guide](docs/DEPLOYMENT.md).

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` / `npm run dev:fixtures` | Development server (Supabase / simulated data) |
| `npm run build` / `npm start` | Production build / server |
| `npm run lint` | ESLint (Next.js core-web-vitals + TypeScript rules, zero warnings) |
| `npm run typecheck` | TypeScript, strict |
| `npm test` | Unit tests (Vitest) |
| `npm run check:secrets` | Fails if keys or `.env` files would be committed; add `-- --bundle` after a build to scan the client bundle |
| `npm run check:env -- web\|jobs` | Validates environment variables without printing values |
| `npm run verify` | Lint + types + tests + secret scan |
| `npm run job -- <job> [--name=<n>]` | Run a background job (`job:local` loads `.env.local`; see [operations](docs/OPERATIONS.md)) |
| `npm run backtest -- <csv>... --from YYYY-MM-DD` | Walk-forward backtest on historical results |
| `npm run verify:deployment -- <url>` | Smoke-test a deployed site |

## Documentation

| Guide | Covers |
|---|---|
| [Deployment](docs/DEPLOYMENT.md) | GitHub → Supabase → Vercel → GitHub Actions, step by step, on free tiers |
| [Database setup](docs/DATABASE_SETUP.md) | Supabase project, migrations, first admin, backups |
| [API setup](docs/API_SETUP.md) | API-Football key, request budget, plan limits |
| [Operations](docs/OPERATIONS.md) | Jobs, schedules, retries, admin dashboard |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | Symptoms → causes → fixes |
| [Architecture](docs/ARCHITECTURE.md) · [Database schema](docs/DATABASE.md) · [Prediction engine](docs/PREDICTION_ENGINE.md) · [Data integration](docs/FOOTBALL_DATA_INTEGRATION.md) | Design references |

## Security

- **Secrets stay out of the repository.** Copy [`.env.example`](.env.example) to `.env.local`, which is git-ignored. CI runs `check:secrets` on every push and scans the built client bundle.
- **Browser exposure:** only the Supabase URL and anon (publishable) key reach the browser. They are safe because Row Level Security is enabled on every table.
- **The service-role key** is used only by server code marked `server-only` and by GitHub Actions jobs.
- **Admin access is checked at three layers:** the request proxy, every server action, and RLS (`is_admin()`).

## Disclaimer

Predictions are probabilities, not certainties, and are not betting advice. Vercel Hobby is for personal, non-commercial projects.
