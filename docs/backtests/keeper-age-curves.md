# Keeper age curves: backtest

Built 2026-12-01 by `packages/engine/scripts/build-age-curves.mjs` from nflverse stats_player_week + players.csv birth dates, half-PPR, weeks 1-17.

**Question:** a keeper's value is next season's points. Does adjusting this season's production for the player's age predict next season better than ignoring age?

**Test:** every fantasy-starter season from 2018-2025 -> next season (1248 player-seasons). For each season, the age curves are rebuilt *without* that season, then used to predict it (leave one season out). "Before" = this season's points per game x 17 x 0.85, times the position's average carry-over. "After" = the same, times the age factor. Players who retire or miss the next year count as 0 points.

| Group | Players | Error before (pts) | Error after (pts) | Better by | Rank agreement before | Rank agreement after |
|---|---|---|---|---|---|---|
| All starters | 1248 | 57.0 | 56.4 | 1.0% | 0.546 | 0.561 |
| QB | 192 | 84.7 | 84.7 | 0.0% | 0.352 | 0.352 |
| RB | 384 | 60.1 | 59.3 | 1.4% | 0.514 | 0.535 |
| WR | 480 | 51.2 | 50.4 | 1.7% | 0.493 | 0.529 |
| TE | 192 | 37.4 | 37.4 | 0.0% | 0.417 | 0.417 |
| RB and WR aged 28+ | 176 | 55.0 | 52.4 | 4.6% | 0.475 | 0.448 |
| RB and WR aged 25 and under | 508 | 55.5 | 55.1 | 0.7% | 0.511 | 0.509 |

"After" is what the app uses: RB and WR adjusted for age, QB and TE left as they were. Adjusting QBs and TEs too was tested and made them slightly worse (QB error 85.5 vs 84.7, TE 37.9 vs 37.4), so their curves are shown below for reference only.

Error = average miss on next season's total half-PPR points. Rank agreement = Spearman correlation between the predicted and actual order (1.0 = perfect order).

## The curves (1.00 = a typical starter at that position)

| Age this season | QB | RB | WR | TE |
|---|---|---|---|---|
| 22 | 1.11 | 1.09 | 1.11 | 1.04 |
| 24 | 1.09 | 1.07 | 1.07 | 1.09 |
| 26 | 1.04 | 1.01 | 1.02 | 1.07 |
| 28 | 0.97 | 0.92 | 0.95 | 1.01 |
| 30 | 0.97 | 0.84 | 0.87 | 0.96 |
| 32 | 1.00 | 0.77 | 0.81 | 0.92 |
| 34 | 0.98 | 0.70 | 0.74 | 0.84 |

Read: a 30-year-old RB is expected to keep about 84% of what a typical starting RB keeps from one year to the next; a 24-year-old about 107%.

## Limits

- The keeper tool's input is this season's *projected* production (Sleeper), not actual points, so live accuracy will differ a little from this test.
- Small samples past 33 (RB), 34 (WR) and 37 (QB/TE): the curve holds its last measured value there.
- Team changes, contracts and rookies aren't in this yet; they come with our own season projections (Phase 3).
