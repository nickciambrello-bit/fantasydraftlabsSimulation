# Weekly Matchup Report: do our best and worst matchups really score above and below expectation?

Step 2 of the Weekly Matchup Report. Code: `research/weekly-report/backtest.py` (uses the same
`packages/projections/fdl_proj/report.py` the report uses). Raw numbers: `weekly-report-matchups.json`.

## How the test works

- Seasons 2022-2026, report weeks 5 to the end of each season (so every defense has 4+ games). 1,368 best-5
  matchups and 1,368 worst-5 matchups.
- For each week, defense-vs-position ranks are rebuilt from games **before** that week only, the same way the
  report builds them. No future results leak in.
- Among the teams playing that week we take the 5 best and 5 worst matchups at each position (QB, RB, WR, TE),
  like the report does, scored half PPR.
- **Expectation** = the offense's own normal output at that position: its average before the week, mixed with 4
  games of league average. We then compare what the offense's players at that position really scored that week.

## Result: yes, at every position

Average half-PPR points above (+) or below (-) the offense's normal output, for the whole position group:

| Position | Best 5 matchups | Middle | Worst 5 matchups | Gap | Seasons gap went the right way |
|---|---|---|---|---|---|
| QB | +1.51 | -0.08 | -1.46 | 2.97 | 5 of 5 |
| RB | +2.17 | -0.01 | -1.40 | 3.57 | 5 of 5 |
| WR | +0.95 | -0.45 | -2.14 | 3.10 | 4 of 5 |
| TE | +1.30 | +0.37 | -0.41 | 1.72 | 4 of 5 |
| All | +1.49 | -0.04 | -1.35 | 2.84 | 5 of 5 |

The two misses: WR in 2024 (gap -2.5) and TE in 2023 (gap -0.6).

**Plain-English catch:** this is an average. One game is close to a coin flip: 51% of best-5 matchups beat
expectation and 61% of worst-5 matchups fell short. The worst matchups are the more reliable signal.

## Adjusting for the offenses faced helps

| Rank method | Best 5 | Worst 5 | Gap | Seasons right way |
|---|---|---|---|---|
| Adjusted for offenses faced (what the report uses) | +1.49 | -1.35 | 2.84 | 5 of 5 |
| Raw points allowed, no adjustment | +1.33 | -1.13 | 2.47 | 5 of 5 |
| Last 5 games only | +1.30 | -1.14 | 2.44 | 5 of 5 |

So the report ranks by the adjusted full-season number and shows the last-5 rank next to it as context.

## Compared with Sleeper's projection (2025-2026 only)

Same best/worst 5, but the expectation is now Sleeper's projection for the same players (Sleeper's projection
already includes the opponent).

| Position | Best 5 | Worst 5 | Gap | Gap by season |
|---|---|---|---|---|
| QB | -0.97 | -2.58 | 1.61 | 2025: 1.89, 2026: 1.24 |
| RB | +0.27 | +0.32 | -0.05 | 2025: -0.37, 2026: 0.34 |
| WR | +1.28 | -1.10 | 2.38 | 2025: 3.58, 2026: 1.01 |
| TE | +1.48 | -0.02 | 1.50 | 2025: 1.25, 2026: 1.79 |
| All | +0.51 | -0.85 | 1.36 | 2025: 1.59, 2026: 1.10 |

About half of the matchup effect is already inside the projection; the rest (about 1.4 points for a whole
position group, none for RBs) is small. This does **not** change any projection: the Dec 4 test found that adding
opponent and Vegas numbers on top of our blended projection did not improve accuracy. As planned, the report's
matchup notes **explain** the projection and are never added to it.

## Verdict

Passes. Best-5 matchups beat the offense's normal output and worst-5 fell short at all four positions, with the
gap going the right way in 5 of 5 seasons overall. Safe to build the report page on these ranks (step 3).
