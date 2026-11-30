# Player outlook backtest

Half-PPR season totals (weeks 1-17), seasons 2018-2025, leave-one-season-out: each season is predicted using only the other seasons.
Players: drafted QB1-24, RB1-50, WR1-60, TE1-24 by preseason ADP. "Avg miss" is the mean absolute difference between the expected and actual season total, in fantasy points. "Bias" is predicted minus actual on average (positive = too optimistic).

| Position | Player-seasons | In 10th-90th range (target 80%) | In 25th-75th range (target 50%) | Avg miss: analogs | Avg miss: v1.7.1 formula | Avg miss: repo formula | Bias: analogs | Bias: v1.7.1 | Bias: repo |
|---|---|---|---|---|---|---|---|---|---|
| QB | 182 | 78% | 50% | 66.8 | 89.8 | 70.7 | -1.7 | +79.2 | -11.5 |
| RB | 394 | 81.2% | 49.5% | 55 | 65.6 | 114.8 | -3.5 | +42.5 | +109 |
| WR | 466 | 78.8% | 51.7% | 46.1 | 56 | 85.9 | -2.2 | +27.9 | +76.6 |
| TE | 156 | 76.3% | 48.1% | 37.3 | 90.9 | 53.7 | -0.5 | +89.1 | -40.2 |
| ALL | 1198 | 79.1% | 50.3% | 51.1 | 68.8 | 88.9 | -2.3 | +48.5 | +58.7 |

- **Analogs**: this engine. Real player-seasons drafted at a similar position rank, weighted by closeness.
- **v1.7.1 formula**: Fantasy Draft Labs v1.7.1 fallback when no projections are uploaded, `max(4, base - position rank x decay)` x 17.
- **Repo formula**: Strategy Lab's `estimatePPG` in this repo, a straight line on overall rank, x 17.

Regenerate with `pnpm --filter @fantasy-labs/engine backtest`.
