# Weekly projections benchmark: ESPN vs Sleeper vs ours (half-PPR)

Same player-weeks for every source (all three projected him). Out of sample: our model for each season was trained on earlier seasons only; the app's blend weights were fitted on the other seasons.

### 2021-2025

19,126 player-weeks, 2021-2025.

| Projection | Typical miss (RMSE) | Mean miss | Correlation | Start/sit pairs right |
|---|---|---|---|---|
| ESPN | 6.293 | 4.817 | 0.5701 | 62.57% |
| Sleeper | 6.277 | 4.795 | 0.5719 | 63.29% |
| Ours (model alone) | 6.366 | 4.877 | 0.5527 | 62.30% |
| **App: Sleeper + ours blend** | 6.232 | 4.748 | 0.5777 | 63.46% |
| Try: Sleeper + ESPN + ours | 6.209 | 4.738 | 0.5819 | 63.53% |

### 2026 so far (fresh test: nothing fitted on it)

2,494 player-weeks, 2026 weeks 1-13.

| Projection | Typical miss (RMSE) | Mean miss | Correlation | Start/sit pairs right |
|---|---|---|---|---|
| ESPN | 6.280 | 4.879 | 0.5970 | 63.89% |
| Sleeper | 6.268 | 4.844 | 0.5989 | 64.25% |
| Ours (model alone) | 6.491 | 4.940 | 0.5625 | 62.51% |
| **App: Sleeper + ours blend** | 6.267 | 4.809 | 0.5990 | 64.17% |
| Try: Sleeper + ESPN + ours | 6.248 | 4.810 | 0.6020 | 64.28% |

### Per season (RMSE, lower is better)

| Season | ESPN | Sleeper | Ours (model alone) | **App: Sleeper + ours blend** | Try: Sleeper + ESPN + ours | App beats ESPN | App beats Sleeper |
|---|---|---|---|---|---|---|---|
| 2021 | 6.250 | 6.367 | 6.446 | 6.285 | 6.228 | no | yes |
| 2022 | 6.189 | 6.182 | 6.226 | 6.115 | 6.108 | yes | yes |
| 2023 | 6.409 | 6.175 | 6.265 | 6.150 | 6.163 | yes | yes |
| 2024 | 6.293 | 6.323 | 6.454 | 6.315 | 6.270 | no | yes |
| 2025 | 6.327 | 6.334 | 6.434 | 6.294 | 6.278 | yes | yes |
| 2026 | 6.280 | 6.268 | 6.491 | 6.267 | 6.248 | yes | yes |

App blend beat ESPN in 4/6 seasons and Sleeper in 6/6.

### By position, 2021-2025 (RMSE)

| Position | ESPN | Sleeper | Ours (model alone) | **App: Sleeper + ours blend** | Try: Sleeper + ESPN + ours |
|---|---|---|---|---|---|
| QB | 7.455 | 7.477 | 7.578 | 7.388 | 7.349 |
| RB | 6.514 | 6.464 | 6.630 | 6.439 | 6.419 |
| WR | 6.113 | 6.094 | 6.158 | 6.057 | 6.036 |
| TE | 5.198 | 5.212 | 5.208 | 5.157 | 5.140 |

### Including players who ended up not playing (scored 0), all seasons

| Projection | RMSE | Mean miss |
|---|---|---|
| ESPN | 6.298 | 4.838 |
| Sleeper | 6.275 | 4.809 |
| Ours (model alone) | 6.398 | 4.925 |
| **App: Sleeper + ours blend** | 6.238 | 4.774 |

### Were stored numbers edited after the games?

Boom game = scored 2x last week's projection. If a site rewrote its numbers after the fact, its projection for a boom week would jump above last week's. Ratio = this week's projection / last week's.

| Source | Boom weeks | Ratio in boom weeks | Ratio otherwise |
|---|---|---|---|
| ESPN | 945 | 1.071 | 0.994 |
| Sleeper | 1,010 | 1.063 | 0.993 |
| Ours | 1,152 | 1.101 | 1.016 |

Three-source weights (ours, ESPN; rest Sleeper) fitted leaving each season out: 2021: QB 0.35/0.35, RB 0.20/0.30, WR 0.25/0.35, TE 0.40/0.30; 2022: QB 0.30/0.40, RB 0.15/0.35, WR 0.25/0.40, TE 0.35/0.45; 2023: QB 0.35/0.45, RB 0.15/0.50, WR 0.20/0.50, TE 0.40/0.40; 2024: QB 0.35/0.40, RB 0.25/0.30, WR 0.30/0.30, TE 0.40/0.35; 2025: QB 0.35/0.40, RB 0.15/0.40, WR 0.30/0.35, TE 0.40/0.40; fresh: QB 0.35/0.40, RB 0.20/0.35, WR 0.25/0.35, TE 0.40/0.40
