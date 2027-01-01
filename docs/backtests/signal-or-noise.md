# "Signal or noise?" card on the player pop-up (Jan 1, 2027)

**Question.** When a player is beating (or missing) what we expected, how much of it should you believe, and can a card explain why in terms of workload vs touchdowns? Nick's rule: explanation only, no change to projections or rankings.

**Answer in short.**

1. **Touchdowns are the noisy part.** Split each player's "points a game so far minus what we expected before the season" into workload, efficiency and touchdowns. About **70%** of a workload change and about **60%** of an efficiency change showed up again over the rest of the season; only about **25%** of touchdown luck did. Same order with every season left out (2021-2026).
2. **The card's label holds up.** When a surprise was mostly workload, about **64%** of it stuck; when it was mostly touchdowns, **39%** did. Workload beat touchdowns in **6 of 6 seasons** (closest: 2021, 63% vs 60%). That was the pass bar set before building the card.
3. **"Believe now" is as good as the projections, not better.** Expected + the share of each part that usually sticks misses the rest-of-season average by 3.44 points a game; next week's projection (what the app already shows) by 3.48. Better in 4 of 6 seasons, about a tie overall. So the card shows it as an explanation next to the projection, and nothing else uses it.
4. **Early in the season almost nothing sticks from touchdowns** (9% after week 3), and more of everything sticks as the season goes on (after week 9: workload 74%, touchdowns 39%). The card uses its position's factors for the stage of the season it's shown in (after weeks 3-6, 7-10, 11+), each kept between 0 and 1.
5. QBs are the exception on workload: pass attempts follow game script, so only ~15% of a QB's attempt change stuck, while their efficiency (yards per attempt) stuck ~70%.

## What the card shows

- **Expected**: his week 1 projection (Sleeper's stored number, in your league's scoring; his first projected game in weeks 2-3 if he wasn't projected in week 1).
- **So far**: points a game in the games he played.
- **Believe now**: expected + the share of each part below that carried over in past seasons at this point of the season.
- **Workload** (QB pass attempts + carries, RB carries + targets, WR/TE targets + carries, a game vs expected), **Efficiency** (yards and catches per opportunity) and **Touchdowns** (a game vs expected): how many points a game each added or cost, and "usually X% sticks".
- His **snap share** (season, and the last three if it moved), as context. There is no preseason snap projection to compare with, so snaps are not one of the parts.
- A label: **Signal** (workload explains at least half of the difference), **Noise** (touchdowns do), **Mixed**, or **On track** (within 2 points a game).
- Shown for QB/RB/WR/TE after week 3 with 3+ games and a preseason projection of 5+ half-PPR points (the players tested). Otherwise the card isn't shown.

Code: [lib/signalNoise.ts](../../apps/web/lib/signalNoise.ts), [components/signal-noise.tsx](../../apps/web/components/signal-noise.tsx), factors in [data/signal-noise.json](../../apps/web/data/signal-noise.json). Tests: [test/signalNoise.test.ts](../../apps/web/test/signalNoise.test.ts).

## How it was tested (no peeking)

- Data: Sleeper's weekly stat lines and its stored weekly projections (made before each game), 2021-2026, QB/RB/WR/TE, half-PPR, weeks 1-17 (2026: weeks 1-16, the weeks played so far).
- Checkpoints after weeks 3, 5, 7, 9, 11 and 13. At each, only games up to that week are used; the target is the player's points a game over the rest of the season (4+ games). Players with 3+ games by the checkpoint and a preseason projection of 5+.
- Split: workload = (opportunities a game - expected) x expected non-touchdown points per opportunity; touchdowns = touchdown points a game - expected; efficiency = the rest.
- "How much sticks" is a straight-line fit of rest-of-season surprise on the three parts (the card: one fit per position and stage of the season). For grading "Believe now", the factors for each season were fitted on the other seasons only.
- 2026 examples (card after week 10, then weeks 11-16): Baker Mayfield expected 18.9, 9.1 so far in a touchdown drought (Noise), believe 14.8, then scored 17.4. Josh Allen 19.4 / 25.5 touchdown-heavy (Noise), believe 21.2, then 23.0. Joe Burrow 20.9 / 26.5 (Noise), believe 22.2, then 17.3. CeeDee Lamb 13.1 / 18.4 on more targets (Signal), believe 15.5, then 14.5. Jahmyr Gibbs 19.7 / 25.9 on workload (Signal), believe 23.7, then 28.7 (more than even the card believed).

## Limits

- "Expected" is Sleeper's week 1 projection, which includes the week 1 matchup. The app's own blend isn't stored for past weeks, so the card uses Sleeper's number in every season.
- The factors are fitted in half-PPR and used for every league's scoring.
- Injuries are inside the numbers: a player who played hurt or lost snaps in a game counts as less workload. The card doesn't separate them.
- Regenerate: `python research/signal-noise/fetch.py DATA_DIR` then `python research/signal-noise/backtest.py DATA_DIR out.md apps/web/data/signal-noise.json`. Raw Sleeper numbers stay on the machine that fetched them; only the factors are committed.

## Results (generated by research/signal-noise/backtest.py)

Player-checkpoints: 6,331 (1,296 player-seasons), seasons 2021-2026, checkpoints after weeks 3, 5, 7, 9, 11, 13.

### How much of each part carries into the rest of the season

Factor = points per game over the rest of the season for each 1 point per game of that part so far (1.0 = all of it sticks, 0 = none). Fitted on all seasons; by season = fitted leaving that season out.

| | Usage | Efficiency | Touchdowns |
|---|---|---|---|
| All | 0.70 | 0.63 | 0.26 |
| QB | 0.15 | 0.69 | 0.28 |
| RB | 0.95 | 0.72 | 0.17 |
| WR | 0.67 | 0.49 | 0.33 |
| TE | 0.58 | 0.75 | 0.04 |
| Without 2021 | 0.72 | 0.62 | 0.22 |
| Without 2022 | 0.74 | 0.65 | 0.28 |
| Without 2023 | 0.63 | 0.61 | 0.28 |
| Without 2024 | 0.71 | 0.58 | 0.22 |
| Without 2025 | 0.69 | 0.67 | 0.27 |
| Without 2026 | 0.69 | 0.62 | 0.28 |

### By checkpoint

| After week | Player-checkpoints | Usage | Efficiency | Touchdowns |
|---|---|---|---|---|
| 3 | 1,147 | 0.54 | 0.43 | 0.09 |
| 5 | 1,205 | 0.58 | 0.49 | 0.24 |
| 7 | 1,186 | 0.66 | 0.64 | 0.33 |
| 9 | 1,145 | 0.74 | 0.76 | 0.39 |
| 11 | 1,041 | 0.91 | 0.92 | 0.37 |
| 13 | 607 | 0.83 | 0.98 | 0.49 |

### The card's labels: how much of the surprise stuck, by label

Players whose points per game so far were 2+ away from what we expected. "Kept" = the share of that gap still there over the rest of the season.

| Season | usage (n) | usage kept | mixed (n) | mixed kept | touchdowns (n) | touchdowns kept |
|---|---|---|---|---|---|---|
| 2021 | 255 | 63% | 222 | 62% | 179 | 60% |
| 2022 | 264 | 49% | 156 | 30% | 198 | 40% |
| 2023 | 272 | 78% | 212 | 54% | 191 | 37% |
| 2024 | 234 | 67% | 208 | 65% | 189 | 46% |
| 2025 | 227 | 66% | 201 | 54% | 175 | 25% |
| 2026 | 146 | 60% | 175 | 51% | 168 | 25% |
| All | 1,398 | 64% | 1,174 | 54% | 1,100 | 39% |

Usage-driven surprises kept more than touchdown-driven ones in 6 of 6 seasons.

Same split, over- vs under-performers (all seasons):

| Label | Ahead of expectations: n, kept | Behind: n, kept |
|---|---|---|
| usage | 448, 53% | 950, 70% |
| mixed | 452, 42% | 722, 63% |
| touchdowns | 524, 23% | 576, 56% |

### What to believe now: predicting the rest-of-season points per game

Typical miss (RMSE, points per game) over the same player-checkpoints. Lower is better.

| Season | Preseason expectation (week 1 projection) | Season average so far | Believe now (card factors, fitted without that season) | Next week's projection (what the app shows) |
|---|---|---|---|---|
| 2021 | 4.19 | 3.95 | 3.53 | 3.79 |
| 2022 | 3.70 | 4.00 | 3.32 | 3.37 |
| 2023 | 3.91 | 3.70 | 3.27 | 3.14 |
| 2024 | 4.08 | 3.89 | 3.68 | 3.54 |
| 2025 | 3.83 | 3.98 | 3.42 | 3.46 |
| 2026 | 3.80 | 4.02 | 3.42 | 3.54 |
| All | 3.93 | 3.92 | 3.44 | 3.48 |

Next week's projection was as good as or better than 'Believe now' in 2 of 6 seasons.

### The card's factors (by position and stage of the season, kept between 0 and 1)

| Position | From week | Usage | Efficiency | Touchdowns |
|---|---|---|---|---|
| QB | 4 | 0.19 | 0.43 | 0.19 |
| QB | 8 | 0.17 | 0.96 | 0.23 |
| QB | 12 | 0.05 | 0.85 | 0.67 |
| RB | 4 | 0.86 | 0.60 | 0.03 |
| RB | 8 | 0.88 | 0.76 | 0.37 |
| RB | 12 | 1.00 | 0.93 | 0.24 |
| WR | 4 | 0.53 | 0.34 | 0.25 |
| WR | 8 | 0.67 | 0.51 | 0.43 |
| WR | 12 | 0.88 | 0.88 | 0.42 |
| TE | 4 | 0.44 | 0.64 | 0.00 |
| TE | 8 | 0.61 | 0.85 | 0.13 |
| TE | 12 | 0.82 | 0.81 | 0.15 |
