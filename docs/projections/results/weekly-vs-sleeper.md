# Weekly projections: ours vs Sleeper vs a blend

18,790 player-weeks, 2021-2025 (QB/RB/WR/TE who played, projected 4+ half-PPR points by either source). Every number is out of sample: our model for a season was trained on earlier seasons only, and blend weights / ranges were fitted on the other four seasons.

## 1. Average projection

| Projection | Typical miss (RMSE) | Mean miss | Bias | Correlation | Seasons better than the app today |
|---|---|---|---|---|---|
| Sleeper as the app uses it today (WR x0.955) | 6.293 | 4.789 | -0.01 | 0.5725 | - |
| Sleeper raw | 6.297 | 4.817 | +0.15 | 0.5724 | 2/5 |
| Ours | 6.431 | 4.943 | -0.01 | 0.5447 | 0/5 |
| Season-to-date average (shrunk) | 6.497 | 4.958 | -0.23 | 0.5328 | 0/5 |
| **Blend (Sleeper + ours)** | 6.263 | 4.779 | -0.02 | 0.5763 | 5/5 |

Per season (RMSE):

| Season | App today | Sleeper raw | Ours | Blend |
|---|---|---|---|---|
| 2021 | 6.353 | 6.375 | 6.487 | 6.301 |
| 2022 | 6.164 | 6.168 | 6.265 | 6.117 |
| 2023 | 6.228 | 6.217 | 6.353 | 6.207 |
| 2024 | 6.369 | 6.356 | 6.536 | 6.359 |
| 2025 | 6.353 | 6.365 | 6.515 | 6.335 |

By position (RMSE):

| Position | App today | Ours | Blend | Weight on ours |
|---|---|---|---|---|
| QB | 7.476 | 7.636 | 7.408 | 0.35 |
| RB | 6.458 | 6.701 | 6.440 | 0.20 |
| WR | 6.091 | 6.177 | 6.067 | 0.30 |
| TE | 5.282 | 5.337 | 5.255 | 0.35 |

Blend weight on ours, fitted leaving each season out: 2021: QB 0.35, RB 0.20, WR 0.30, TE 0.30; 2022: QB 0.35, RB 0.20, WR 0.30, TE 0.35; 2023: QB 0.35, RB 0.20, WR 0.30, TE 0.40; 2024: QB 0.35, RB 0.25, WR 0.35, TE 0.40; 2025: QB 0.35, RB 0.25, WR 0.35, TE 0.35

## 2. Start/sit calls

Every pair of same-position players in the same week, both projected 6+: how often the one projected higher scored more.

| Projection | Right call |
|---|---|
| Sleeper as the app uses it today (WR x0.955) | 63.27% |
| Sleeper raw | 63.27% |
| Ours | 61.97% |
| **Blend (Sleeper + ours)** | 63.35% |

## 3. Floor / median / ceiling

A good 10th/50th/90th percentile has 10% / 50% / 90% of real games below it (a game exactly on the line counts half). Pinball loss: lower is better.

| Ranges | Below floor (p10) | Below median | Below ceiling (p90) | Loss p10 / p50 / p90 |
|---|---|---|---|---|
| Today: app projection x one spread per position | 13.8% | 52.1% | 87.6% | 0.815 / 2.353 / 1.344 |
| New: blend x spread by position and projection size | 9.7% | 50.1% | 89.8% | 0.792 / 2.340 / 1.291 |

## 4. Including players who ended up not playing (scored 0)

| Projection | RMSE | Mean miss |
|---|---|---|
| Sleeper as the app uses it today (WR x0.955) | 6.234 | 4.745 |
| Sleeper raw | 6.240 | 4.775 |
| Ours | 6.416 | 4.960 |
| **Blend (Sleeper + ours)** | 6.211 | 4.750 |

## 5. Were Sleeper's stored projections edited after the games?

If they were, players who got hurt early in a game would show a lower stored projection than the week before, and players who boomed would show a higher one. Ratio = this week's projection / last week's.

| Group | Player-weeks | Sleeper ratio | Ours ratio |
|---|---|---|---|
| Normal game | 8,719 | 1.001 | 1.011 |
| Left early (snaps under half his usual) | 292 | 0.909 | 1.006 |
| Not a boom game | 8,351 | 0.995 | 1.009 |
| Boom game (2x last week's projection) | 660 | 1.039 | 1.035 |

## 6. Fresh test: 2026 weeks 1-12

2,395 player-weeks no model, weight or range was fitted on (our weekly model trained on 2022-2025; blend weights and ranges from 2021-2025).

| Projection | RMSE | Mean miss | Correlation |
|---|---|---|---|
| Sleeper as the app uses it today | 6.345 | 4.895 | 0.5919 |
| Ours | 6.598 | 5.039 | 0.5501 |
| **Blend** | 6.343 | 4.879 | 0.5924 |

Start/sit pairs right: app today 64.25%, blend 64.11%.

Ranges: 8.6% under the p10, 49.4% under the p50, 89.7% under the p90.
