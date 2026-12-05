# Consistency rating: weekly test

18,847 player-weeks 2021-2025 (same set as the weekly projections backtest). 94% had 6+ earlier games for a rating. Everything fitted on the other seasons.

## 1. Average weekly projection

| Projection | Typical miss (RMSE) | Seasons better than blend |
|---|---|---|
| Today's blend (Sleeper + ours) | 6.2567 | - |
| Blend + consistency nudge | 6.2576 | 3/5 |

Nudge size (change in projection per 1 sd steadier), fitted on other seasons: 2021: QB -1.0%, RB +1.5%, WR -0.7%, TE -2.8%; 2022: QB -1.8%, RB +1.4%, WR -0.4%, TE -1.4%; 2023: QB -1.0%, RB +1.6%, WR -0.0%, TE -0.2%; 2024: QB -1.2%, RB +1.6%, WR -0.3%, TE -1.2%; 2025: QB -2.2%, RB +0.3%, WR -0.8%, TE -3.5%

Did steady players beat their projection? (actual minus blend, points per game)

| Third | 2021 | 2022 | 2023 | 2024 | 2025 |
|---|---|---|---|---|---|
| steadiest | -0.62 | -0.50 | +0.10 | +0.49 | +0.10 |
| middle | -0.24 | -0.06 | +0.23 | +0.68 | +0.04 |
| streakiest | -0.43 | -0.02 | +0.71 | +0.46 | -0.35 |

## 2. Floor and ceiling (10th / 90th percentile)

A good floor has 10% of games under it, a good ceiling 90%. Pinball loss: lower is better (sum of p10 + p50 + p90).

| Ranges | Loss (all) | Seasons better than today |
|---|---|---|
| Today: by position x projection size | 4.4194 | - |
| + consistency rating thirds | 4.4300 | 0/5 |
| + raw swing thirds | 4.4263 | 1/5 |

The real question: with today's ranges, do steady players actually land inside a tighter range?

| Group (today's ranges) | Player-weeks | Under floor (should be 10%) | Under ceiling (should be 90%) | Range width (p90-p10, pts) | Actual spread of results (sd of actual/projection) |
|---|---|---|---|---|---|
| steadiest third by rating | 5,885 | 9.2% | 90.2% | 15.4 | 0.806 |
| middle third by rating | 5,883 | 9.6% | 89.9% | 15.6 | 0.833 |
| streakiest third by rating | 5,881 | 9.9% | 89.6% | 14.8 | 0.847 |
| steadiest third by raw swing | 5,885 | 9.5% | 90.2% | 17.7 | 0.640 |
| middle third by raw swing | 5,883 | 9.4% | 90.0% | 15.4 | 0.817 |
| streakiest third by raw swing | 5,881 | 9.9% | 89.5% | 12.7 | 0.992 |

By season, share under today's floor, steadiest vs streakiest third (rating):

| Season | Steadiest | Streakiest |
|---|---|---|
| 2021 | 11.7% | 11.0% |
| 2022 | 11.5% | 10.7% |
| 2023 | 8.3% | 7.0% |
| 2024 | 6.4% | 9.3% |
| 2025 | 8.9% | 11.3% |
