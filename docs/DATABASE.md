# GoalPredict — Database Design

> Status: **Implemented** in `supabase/migrations/` · How to run: [`supabase/README.md`](../supabase/README.md)
>
> This replaces the earlier draft. Table names now follow the agreed naming: `competitions` → `leagues`, `matches` → `fixtures` + `match_results`, `team_ratings` → `team_form`, `prediction_evaluations` → `prediction_results`, `sync_runs` → `api_sync_logs`.

## Entity relationships

```
leagues 1─* seasons 1─* fixtures *─1 teams (home)
   │                      │      *─1 teams (away)
   │                      ├─0..1 match_results
   │                      ├─0..2 team_match_stats *─1 teams
   │                      └─*    predictions 1─* prediction_scores
   │                                   │ 1─0..1 prediction_results ─1 match_results
   │                                   └─ superseded_by → predictions
   └─* user_favorites *─1 auth.users 1─1 profiles
teams 1─* team_form *─1 seasons
api_sync_logs ─ (optional) leagues / seasons / auth.users
```

## Tables

| Table | Purpose | Key constraints |
|---|---|---|
| `profiles` | role per auth user (`user` / `admin`) | auto-created on signup; role-escalation trigger |
| `leagues` | competitions (EPL … UCL, UEL, UECL) | unique `slug`; unique `(external_provider, external_id)` |
| `seasons` | league seasons | unique `(league_id, name)`; one `is_current` per league |
| `teams` | clubs / national teams | unique `slug`; unique external id |
| `fixtures` | scheduled matches | unique `(external_provider, external_id)`; composite FK to season+league; `is_published` gates public access |
| `match_results` | final (90') score, HT, ET, penalties; generated `outcome` | 1:1 with fixture |
| `team_match_stats` | xG, shots, possession, cards … per side | unique `(fixture_id, team_id)` and `(fixture_id, is_home)`; team must play on that side |
| `team_form` | dated form and strength snapshots (overall/home/away, window N) | unique `(team_id, season_id, scope, window_size, as_of)` |
| `predictions` | model outputs: xG, 1X2, most likely score, O/U 2.5, BTTS, markets, analysis, inputs snapshot | lifecycle triggers; one `published` per fixture+model; 1X2 sums to 1 |
| `prediction_scores` | exact scoreline probability matrix, one row per scoreline | unique `(prediction_id, home_goals, away_goals)`; frozen once published |
| `prediction_results` | evaluation: outcome / exact-score hit (generated), Brier, log-loss, RPS | one per prediction; FK pair guarantees same fixture; requires a match result |
| `api_sync_logs` | provider sync job audit (counts, quota, errors, cursor) | admin-only |
| `user_favorites` | user follows a team **or** a league | exactly one target; no duplicates |

All tables have `created_at` / `updated_at` (maintained by `set_updated_at()`), UUID primary keys and RLS enabled.

## Design notes

- **History is permanent.** Football data FKs use `ON DELETE RESTRICT`. Prediction permanence is enforced by triggers rather than RLS, so it also binds `service_role`.
- **Results are measured at 90 minutes.** `match_results.home_goals/away_goals` is the regulation-time score, the basis for 1X2 and exact-score evaluation. Extra time and penalties are separate columns.
- **Reproducibility.** `predictions.model_inputs` stores the ratings and parameters used. `team_form` snapshots are dated, never overwritten.
- **Index strategy.** Indexes match the main query paths: upcoming and published fixtures by kickoff, a team's recent fixtures, the latest form per team, a fixture's prediction history, and recent and failed sync runs.
- **RLS performance.** Policies call `(select public.is_admin())` and `(select auth.uid())`, so Postgres evaluates each once per statement, not once per row.
