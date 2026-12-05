# Weekly projections: ours vs Sleeper vs a blend

18,726 player-weeks, 2021-2025 (QB/RB/WR/TE who played, projected 4+ half-PPR points by either source). Every number is out of sample: our model for a season was trained on earlier seasons only, and blend weights / ranges were fitted on the other four seasons.

## 1. Average projection

| Projection | Typical miss (RMSE) | Mean miss | Bias | Correlation | Seasons better than the app today |
|---|---|---|---|---|---|
| Sleeper as the app uses it today (WR x0.955) | 6.306 | 4.805 | -0.02 | 0.5685 | - |
| Sleeper raw | 6.309 | 4.833 | +0.13 | 0.5683 | 2/5 |
| Ours | 6.404 | 4.920 | +0.02 | 0.5480 | 0/5 |
| Season-to-date average (shrunk) | 6.504 | 4.957 | -0.28 | 0.5302 | 0/5 |
| **Blend (Sleeper + ours)** | 6.265 | 4.786 | -0.01 | 0.5741 | 5/5 |

Per season (RMSE):

| Season | App today | Sleeper raw | Ours | Blend |
|---|---|---|---|---|
| 2021 | 6.372 | 6.393 | 6.475 | 6.310 |
| 2022 | 6.205 | 6.209 | 6.261 | 6.144 |
| 2023 | 6.239 | 6.227 | 6.324 | 6.203 |
| 2024 | 6.363 | 6.351 | 6.482 | 6.342 |
| 2025 | 6.350 | 6.362 | 6.472 | 6.324 |

By position (RMSE):

| Position | App today | Ours | Blend | Weight on ours |
|---|---|---|---|---|
| QB | 7.480 | 7.595 | 7.397 | 0.35 |
| RB | 6.481 | 6.653 | 6.455 | 0.20 |
| WR | 6.124 | 6.197 | 6.094 | 0.30 |
| TE | 5.243 | 5.240 | 5.187 | 0.35 |

Blend weight on ours, fitted leaving each season out: 2021: QB 0.40, RB 0.25, WR 0.35, TE 0.50; 2022: QB 0.35, RB 0.25, WR 0.35, TE 0.50; 2023: QB 0.40, RB 0.25, WR 0.35, TE 0.55; 2024: QB 0.40, RB 0.30, WR 0.35, TE 0.50; 2025: QB 0.40, RB 0.25, WR 0.35, TE 0.50

## 2. Start/sit calls

Every pair of same-position players in the same week, both projected 6+: how often the one projected higher scored more.

| Projection | Right call |
|---|---|
| Sleeper as the app uses it today (WR x0.955) | 63.27% |
| Sleeper raw | 63.27% |
| Ours | 62.29% |
| **Blend (Sleeper + ours)** | 63.45% |

## 3. Floor / median / ceiling

A good 10th/50th/90th percentile has 10% / 50% / 90% of real games below it (a game exactly on the line counts half). Pinball loss: lower is better.

| Ranges | Below floor (p10) | Below median | Below ceiling (p90) | Loss p10 / p50 / p90 |
|---|---|---|---|---|
| Today: app projection x one spread per position | 13.5% | 51.9% | 87.5% | 0.818 / 2.361 / 1.350 |
| New: blend x spread by position and projection size | 9.7% | 50.1% | 89.8% | 0.795 / 2.345 / 1.294 |

## 4. Including players who ended up not playing (scored 0)

| Projection | RMSE | Mean miss |
|---|---|---|
| Sleeper as the app uses it today (WR x0.955) | 6.254 | 4.769 |
| Sleeper raw | 6.260 | 4.799 |
| Ours | 6.390 | 4.937 |
| **Blend (Sleeper + ours)** | 6.221 | 4.763 |

## 5. Were Sleeper's stored projections edited after the games?

If they were, players who got hurt early in a game would show a lower stored projection than the week before, and players who boomed would show a higher one. Ratio = this week's projection / last week's.

| Group | Player-weeks | Sleeper ratio | Ours ratio |
|---|---|---|---|
| Normal game | 8,836 | 0.999 | 1.008 |
| Left early (snaps under half his usual) | 301 | 0.904 | 0.974 |
| Not a boom game | 8,455 | 0.993 | 1.005 |
| Boom game (2x last week's projection) | 682 | 1.038 | 1.038 |

## 6. Fresh test: 2026 weeks 1-12

2,392 player-weeks no model, weight or range was fitted on (our weekly model trained on 2022-2025; blend weights and ranges from 2021-2025).

| Projection | RMSE | Mean miss | Correlation |
|---|---|---|---|
| Sleeper as the app uses it today | 6.330 | 4.894 | 0.5926 |
| Ours | 6.560 | 5.016 | 0.5546 |
| **Blend** | 6.329 | 4.881 | 0.5930 |

Start/sit pairs right: app today 64.25%, blend 64.17%.

Ranges: 8.7% under the p10, 49.9% under the p50, 89.1% under the p90.
