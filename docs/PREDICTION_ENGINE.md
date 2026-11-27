# Prediction engine

> Model `goalpredict-poisson`, engine `1.0.0`. Pure TypeScript in `src/domain/predictions/`, with no I/O and no randomness. No language model is involved: every number comes from the formulas below.

## Model

For a fixture *home i* vs *away j* at prediction time *t*, only matches that kicked off before *t* are used.

```
λ_home = B · H · A_i^home · D_j^away · F_att(i) · F_def(j)
λ_away = B / H · A_j^away · D_i^home · F_att(j) · F_def(i)

B = √(μ_home · μ_away)      league goals per team per match
H = √(μ_home / μ_away)      home advantage (1 at a neutral venue)
P(h, a) = Poisson(h; λ_home) · Poisson(a; λ_away) [· τ_DC(h, a)]   for 0 ≤ h, a ≤ 10, renormalised
```

| Requirement | Implementation |
|---|---|
| Recent form (5–10) | `form.ts`. Last N matches (default 6): W/D/L sequence, points, goals and xG per game. The factor is F = ((observed + k) / (expected + k))^0.35, where "expected" comes from the strength model for those opponents. |
| Home/away attack | `A^home`, `A^away`: venue-specific strengths, shrunk towards the team's overall strength. |
| Defence | `D^home`, `D^away` (> 1 = concedes more than average). |
| Home advantage | `H` from league home/away averages. Removed at neutral venues. |
| Opponent adjustment | Attack and defence are fitted jointly by iterating: a goal against a strong defence counts for more. |
| Expected goals | `λ_home`, `λ_away`, clamped to [0.1, 5] (any clamping is reported). |
| Score matrix | `score-matrix.ts`: 11 × 11, normalised to 1. Dixon–Coles ρ is available but off by default (ρ = 0, pure Poisson). |
| 1X2, top scores, O/U, BTTS | `markets.ts`: all read from the same matrix. |

**Strength estimation** (`strengths.ts`). Each strength is the posterior mean of a Poisson rate under a Gamma prior:

```
strength = (Σ w · observed + k · m) / (Σ w · expected + k)
```

- *w* is a time-decay weight that halves every 180 days.
- *m* is the prior mean: 1 (league average) for overall strengths, and the team's overall strength for venue-specific ones.
- *k* is the prior weight: 4 for overall strengths, 6 for venue-specific ones.

Small samples are therefore pulled towards average instead of producing extreme ratings.

**xG.** When the provider supplied xG for a side, the goal signal is 0.6 × goals + 0.4 × xG. Otherwise it's goals alone. xG is never estimated or filled in, and the share of matches with xG is reported.

## Minimum samples

Below these thresholds the engine returns `{ ok: false, reasons }` with every unmet rule, and nothing is stored.

| Rule | Default |
|---|---|
| League matches in the lookback window (400 days) | 40 |
| Matches per team | 6 |
| Venue matches before venue-specific strength is used | 3 (otherwise the overall strength is used, with a warning) |
| Recent matches before form is applied | 5 (otherwise F = 1, with a warning) |

## Explanation

Each prediction contains:

- **`factors`:** every multiplier above, per side. Their natural logs sum exactly to ln λ, so each factor's contribution is exact.
- **`summary`:** sentences generated from templates using the computed values (baseline, opponent-adjusted strengths vs raw ratios, form, xG availability).
- **`warnings`:** fallbacks, missing xG, clamping and convergence problems.

## Versioning and immutability

- `modelVersion = "1.0.0+" + FNV-1a(config)`. Any parameter change produces a new version automatically. Algorithm changes require bumping `ENGINE_VERSION`.
- The engine returns a deep-frozen object.
- `IssuePrediction` stores a draft together with its scorelines and then calls `publish_prediction()`. The prediction port has no update method, and the database triggers from migration 0005 reject any change to a published prediction, including from the service role.
- Stored 1X2 values are rounded to 6 decimals and scoreline probabilities to 8, using largest-remainder rounding so each still sums to exactly 1.

## Backtesting

`runBacktest(history, { from, to })` is a walk-forward backtest. For each UTC match day, the model is fitted on matches before 00:00 that day. Every match that day is then predicted and scored. It reports:

- Brier score, log loss and RPS.
- 1X2 accuracy, exact-score accuracy and exact-score log loss.
- Goals MAE and calibration buckets.
- The same 1X2 metrics for a **base-rate baseline** (prior H/D/A frequencies).

A test checks that changing any result on or after a given day leaves every earlier prediction unchanged.

```bash
npm run backtest -- E0_2223.csv E0_2324.csv E0_2425.csv E0_2526.csv --from 2024-08-01 --json report.json
```

The CSVs use the football-data.co.uk layout: `Date, Time, HomeTeam, AwayTeam, FTHG, FTAG`.

### Result on real data: Premier League 2024/25 + 2025/26 (default config)

There were 760 candidate matches. 726 were evaluated; 34 were skipped because a promoted team had too little top-flight history. The CSVs contain goals only, so no xG was used.

| Metric | Model | Base rate |
|---|---|---|
| Brier (0..2) | **0.611** | 0.657 |
| Log loss | **1.021** | 1.083 |
| RPS | **0.211** | 0.233 |
| 1X2 accuracy | **49.3 %** | 41.6 % |
| Exact-score accuracy | 10.1 % | – |

**Calibration.** The model is reasonable in the middle of the range but somewhat **overconfident on strong favourites**:

| Predicted | Observed |
|---|---|
| 74 % | 66 % |
| 86 % | 75 % |

It also slightly underestimates outcomes it gives 10–20 %. This is the first thing to tune, for example with stronger shrinkage, a lower form weight or a negative Dixon–Coles ρ. Tune on one season and confirm on another to avoid overfitting.

## Known limitations

- **Promoted teams** have no history in the league, so they are refused until they have 6 matches. A prior based on how promoted teams usually perform would let them be predicted from matchday 1.
- **Cross-league matches** (UCL/UEL) use only that competition's history, which is usually too small. Combining domestic strengths with the `leagues.strength_coefficient` column is the planned approach.
- **Lineups and injuries** are not used yet.
- **No `confidence` value** is stored. The engine reports sample sizes and warnings instead of an invented confidence score.
