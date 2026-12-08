# Weekly projections for start/sit, waivers and Claude (Dec 4, 2026)

**Question.** What weekly information helps Claude give precise start/sit, waiver and matchup advice, and whose weekly projections should the app use: Sleeper's, ours, or a blend?

**Answer in short.**

1. **Sleeper's weekly projections beat ours** on their own (5 of 5 seasons). Sleeper's numbers come from Rotowire's experts, who read news our box-score model can't.
2. **A blend that is mostly Sleeper with 20-35% ours beat Sleeper alone in all 5 seasons 2021-2025**, but by a small margin (typical miss 6.29 -> 6.26 points per player-week). On 2026 weeks 1-12, a season nothing was fitted on, it tied (6.345 vs 6.343). The app now uses the blend for the current week: never worse, slightly better on average.
3. **The real upgrade is the range.** The old floor/ceiling used one shape per position, so floors were too high and ceilings too low (13.8% of games fell under the "10% floor", 12.4% over the "10% ceiling"). The new range depends on position *and* projection size and lands on target: 9.7% under the floor, 50.1% under the median, 10.2% over the ceiling (2026 fresh test: 8.6% / 49.4% / 10.3%).
**Update Dec 5, 2026:** ESPN's weekly projections are now a third source in the current week's blend (typical miss 6.232 -> 6.209, fresh 2026 6.267 -> 6.248). See [beat-the-sites.md](beat-the-sites.md).

4. **Extra weekly info adds nothing on top.** Vegas team totals, opponent points allowed, recent target/carry share, injury-report and practice status, depth chart: each added to the blend made it slightly *worse* out of sample, because Sleeper's experts have already priced them in. Claude still gets the Vegas total and the opponent's record vs the position, but as explanation, not as an extra adjustment.

Full tables: [docs/projections/results/weekly-vs-sleeper.md](../projections/results/weekly-vs-sleeper.md). Code: [research/weekly/](../../research/weekly/).

## How it was tested (no peeking)

- **Ours:** every week of 2021-2025 projected from earlier weeks plus pregame info only (Vegas lines, Friday injury report), with a weekly model trained on earlier seasons ([backtest_weekly.py](../../packages/projections/scripts/backtest_weekly.py)). 2026 weeks 1-12 the same way (`build.py --all-weeks`).
- **Sleeper:** its stored weekly projections for the same weeks (public API, Rotowire numbers), re-scored to the same half-PPR rules. Raw Sleeper numbers are not stored in this repo.
- **Graded on:** 18,790 player-weeks (QB/RB/WR/TE who played and were projected 4+ points by either source), plus 2,395 player-weeks of 2026.
- Blend weights and range tables were always fitted on the *other* seasons (leave one season out).
- "App today" = Sleeper's projection with the app's fact-check correction (WRs x0.955).

## Results

| Projection | Typical miss (RMSE) | Correlation with real score | Start/sit pairs right | Seasons better than app today |
|---|---|---|---|---|
| App today (Sleeper) | 6.293 | 0.573 | 63.27% | - |
| Ours alone | 6.431 | 0.545 | 61.97% | 0/5 |
| **Blend** | **6.263** | **0.576** | **63.35%** | **5/5** |
| 2026 wk 1-12, app today | 6.345 | 0.592 | 64.25% | |
| 2026 wk 1-12, blend | 6.343 | 0.592 | 64.11% | |

"Start/sit pairs right": every pair of same-position players in the same week (both projected 6+), how often the higher projection scored more. The blend and Sleeper agree on almost every call; where they differ it's close to a coin flip. So expect the same start/sit calls as before in most weeks; the blend helps most on QBs (RMSE 7.48 -> 7.41).

Blend weight on ours (fitted on 2021-2025): QB 0.35, RB 0.20, WR 0.30, TE 0.35. K and DEF stay Sleeper-only. When Sleeper projects a player at ~0 (it knows he's out or lost his job) the app keeps Sleeper's number.

### Floor / median / ceiling

| Ranges | Under floor (target 10%) | Under median (50%) | Under ceiling (90%) | Pinball loss p10 / p50 / p90 |
|---|---|---|---|---|
| Old: one shape per position | 13.8% | 52.1% | 87.6% | 0.815 / 2.353 / 1.344 |
| **New: by position and projection size** | **9.7%** | **50.1%** | **89.8%** | **0.792 / 2.340 / 1.291** |
| New, 2026 fresh test | 8.6% | 49.4% | 89.7% | |

Why it matters: a WR projected for 5 points has a ceiling about 2.5x his projection; a WR projected for 16 only about 1.7x. The old shape gave both the same multiplier, so it under-sold low-projection boom players (relevant when you're an underdog) and over-sold stars' ceilings. The median sits below the projection (big games pull the average up), which is what "half the time he scores under X" really looks like.

The start/sit simulation draws each player's week from the same new shape, so Claude's floors/ceilings and the win % agree.

### What other weekly info adds on top of the blend

A model of what the blend misses, using each extra piece of info, graded leaving one season out (lower is better; blend alone 6.263):

| Added info | Typical miss |
|---|---|
| Nothing (model with only the blend) | 6.271 |
| Vegas team total, spread, home/away | 6.266 |
| Opponent's points allowed to the position | 6.272 |
| Recent usage (last 3 games' target/carry share, points) | 6.269 |
| Injury report + practice status | 6.270 |
| Depth chart rank | 6.271 |
| All of the above | 6.268 |

None beats the plain blend: Sleeper's projections already include them.

### Were Sleeper's stored projections edited after the games?

Sleeper's stored rows carry a "last modified" time just after Monday night's game each week, so we checked whether they were revised using results. If they were, players who boomed would show a stored projection well above the week before. They don't (1.039 vs ours 1.035). Players who left a game early show a 9% lower stored projection than the week before (ours: no change), which could be late pregame news (Sunday-morning reports we don't read) or a small after-the-fact edit; either way it's 292 of 9,011 player-weeks and worth about 0.015 points of typical miss, far less than the gap between Sleeper and ours. A clean check runs after week 13 of 2026: Sleeper's week 13 numbers were saved before Thursday's game and will be compared with what Sleeper stores after the week.

### JandO before/after (2025 and 2026 weeks 1-12)

The JandO fact-check ([factcheck-jando.ts](../../apps/web/scripts/factcheck-jando.ts)) replayed with the new week shape. Our weekly model only exists for the current week in the live app, so this replay checks the new range/simulation, not the blend.

| | Before | After |
|---|---|---|
| Matchup win chance, Brier (both seasons, 312 matchups) | 0.2281 | 0.2286 |
| Favorite won, 2025 / 2026 | 64% / 61% | 66% / 59% |
| Start/sit vs projection-only lineup, pts/week 2025 / 2026 | +0.00 / +0.01 | +0.14 / -0.13 |
| Start/sit vs the lineup actually set, when different, pts/week 2025 / 2026 | +2.27 / +1.21 | +2.53 / +1.00 |

No real change in one league's 312 matchups (differences are noise). The calibration gain shows up at the player level, where there are 18,790 games to measure it.

## What changed in the app

- Every place that uses this week's projection (Start/Sit, Waivers, Trade, season odds' current week, the prediction ledger and the Claude tools) now uses the blend when our daily file covers this week, otherwise Sleeper's number as before.
- Claude tools: `start_sit`, `team_roster` and `waiver_pickups` show floor / median / ceiling; new `weekly_projections` tool for any players, a roster, or the best free agents, with Sleeper's and our numbers side by side plus team implied points and the opponent vs the position.
- Daily projections build: the "current week" now comes from the NFL schedule (first week with a game not yet final), so after Thursday night's game it still projects the rest of that week. Fixed the live matchup input, which was 0 for the coming week (the model was trained with real values).

## Next

- Grade the blend live: the prediction ledger now logs the blended numbers, so the Track record page shows it week by week.
- Re-check the Sleeper edit question after week 13 (scheduled).
- Our model loses most on injury returns and role changes; news-aware inputs (snap counts, beat reports) are where a future edge could come from.

## Update, Dec 5 2026: model v2 (snap counts and role changes) + disagreement flag

Nick asked why the app's weekly numbers look like Sleeper's (they do: the blend is mostly Sleeper, typical change ~0.3 points) and asked for (1) a flag when the two disagree by 2+ points and (2) a better model, giving ours more weight only if accuracy says so.

**New inputs** (all free, nflverse): offensive snap share last game and last 3 games (Pro Football Reference via nflverse), weeks since he last played (injury returns), and the target/carry share of teammates who have been playing but are Doubtful/Out this week (vacated volume).

Same 18,790 player-weeks, 2021-2025, every number out of sample:

| | v1 (before) | v2 (after) |
|---|---|---|
| Ours alone, RMSE | 6.431 | **6.394** (better 5/5 seasons) |
| Ours alone, correlation | 0.545 | 0.552 |
| Blend, RMSE (same 20-35% weights) | 6.263 | **6.255** (better 5/5 seasons) |
| Blend with refitted weights (25-50% ours) | | 6.254 |
| Start/sit pairs right (app today 63.27%) | 63.35% | 63.45% |
| 2+ point splits: real score moved our way | 54.1% | 55.1% |

**Fresh test, 2026 weeks 1-12** (2,395 player-weeks): ours alone 6.598 -> 6.574 (better), blend at the same weights 6.343 -> 6.344, blend with the refitted higher weights 6.350, Sleeper (app today) 6.345.

**Decision.** v2 replaces v1 (better on its own in all 6 seasons). Our share in the blend stays at 20-35%: the higher weights the refit wanted were no better on 2021-2025 (6.254 vs 6.255) and slightly worse on 2026, so per the before/after rule they don't ship. Ranges re-fitted on the v2 blend: 8.7% / 49.9% / 89.1% under floor / median / ceiling on 2026.

**Disagreement flag.** When ours and Sleeper's differ by 2+ points (league scoring), Claude's tools return a `sourcesDisagree` note and the Start/Sit page shows "Our model +x.x vs Sleeper". In 2021-2025 that happened in about 28% of graded player-weeks; the real score moved our way 55% of the time, by about a third of the gap on average, which is what the blend already does. So it's a lean, not a reason to overrule the blend.

What could still move our share up: news our box-score inputs can't see (beat-writer reports, coach quotes, depth-chart moves mid-week). Those need a paid feed or reading the news, so they're left for later.

## Check, Dec 8 2026: did Sleeper change week 13 projections after the games?

Sleeper's week 13 projections were saved on Thursday Dec 3 (before Thursday night's game) and compared with what Sleeper stores on Tuesday Dec 8, graded on the real week 13 scores (160 players projected 4+ half-PPR points who played).

- 85% of stored numbers changed, by 0.8 points on average (mostly down 0.4).
- The changes barely track what happened (correlation 0.09 with the surprise). Players who doubled their projection were moved up only 0.1 on average, and duds down 0.1. That looks like Friday-Sunday news (injury reports, inactives), not editing after the games.
- Stored numbers miss real scores by 6.43 points vs 6.46 for Thursday's numbers: a 0.03 gap.

**What it means.** The app reads Sleeper live on Sunday, so it sees most of that late news too; the 2021-2025 Sleeper comparison is fair to what the app actually uses. The 0.03 gap is about the size of the blend's edge (6.29 -> 6.26), so the blend's lead over "Sleeper on Thursday" is real but its lead over "Sleeper on Sunday morning" is smaller than the backtest shows. The prediction ledger, which saves both numbers before kickoff, settles it as weeks build up.
