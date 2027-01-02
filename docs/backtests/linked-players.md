# Linked players in the matchup sim (Jan 2, 2027)

**Question.** The matchup sim draws every player's week on his own, so a QB and his WR never boom together, and a defense never has a bad day *because* the QB it faces had a great one. Do real games show those links, and does adding them to the sim make win odds more accurate? Nick's rule: ship only if win odds get more accurate (Brier score and calibration).

**Answer in short: the links are real, but adding them doesn't make win odds more accurate. Not shipped.**

1. **The links are real and steady.** A QB's week and his own WR's week line up at about **+0.33** (on a scale where 0 = unrelated and 1 = always together); his TE **+0.29**. A QB and the defense he plays against: **-0.39**. The same sizes show up in every season from 2021 to 2025 (QB with WR: 0.29 to 0.35).
2. **They barely move win odds.** On 109,623 real matchups from 1,500 Sleeper leagues, linking changed a team's win chance by **0.25 percentage points** on average. Only 33 matchups moved by 2 points or more. A lineup has 9 or so players from 9 or so different NFL games, so most matchups have only 0-2 linked pairs, and one linked pair changes the spread of a team's total by a few percent.
3. **Accuracy didn't improve beyond noise.** Brier score 0.20794 without links vs 0.20793 with (lower is better; the gap is 0.00002 ± 0.00001, under two standard errors). Better in 3 of 5 seasons, worse in 2025, tied in 2022. Calibration was the same (average miss 1.17% vs 1.18%). Even in matchups with 2+ strong links the gap was inside the noise.

Pass bar (set before the run): Brier lower by more than 2 standard errors, lower in most seasons, and calibration no worse. **Result: fail.** The app's win odds, start/sit advice and everything else stay as they are.

## What was measured

- Data: Sleeper's stored weekly projections (made before each game) and half-PPR results, 2021-2025, every position with its team and opponent. Fantasy-relevant players only (projection at least QB 10, RB 6, WR 6, TE 5, K 5, DEF 4): 19,700 player-games, 134,000 pairs in the same NFL game.
- Each game becomes a "how good a week was this for him" score: where his actual / projection fell among all games at his position and projection size, as a normal score. That takes out how big the projection was, so a link means "when one beat his projection, so did the other".
- Then the correlation of those scores for each pair type, teammates and opponents.

| Pair (same NFL game) | Teammates | Opponents |
|---|---|---|
| QB and WR | **+0.33** | +0.11 |
| QB and TE | **+0.29** | +0.07 |
| QB and RB | +0.07 | +0.03 |
| QB and QB | | **+0.20** (shootouts) |
| QB and the defense | -0.06 (his own) | **-0.39** (the one he faces) |
| RB and the defense | +0.08 (his own) | **-0.25** (the one he faces) |
| WR and the defense | -0.03 (his own) | -0.13 (the one he faces) |
| K and the defense | **+0.26** (his own) | **-0.32** (the one he faces) |
| RB and K | +0.13 | -0.09 |
| WR and WR | +0.01 | +0.06 |
| RB and WR | -0.03 | +0.02 |
| RB and RB | +0.01 | -0.08 |
| WR and TE | 0.00 | +0.05 |

Full table (every pair, every season): [research/linked-players/results/links-by-season.txt](../../research/linked-players/results/links-by-season.txt).

## How the sim would use them

The engine now has a linked mode (`setLinkedPlayers`, code in [packages/engine/src/season/linkedPlayers.ts](../../packages/engine/src/season/linkedPlayers.ts) and [matchup.ts](../../packages/engine/src/season/matchup.ts), links in [data/player-links.json](../../packages/engine/data/player-links.json)). **It is switched off**, so nothing in the app changes.

- Players in the same NFL game (both lineups) are drawn together with a Gaussian copula: each player keeps exactly his own range (floor, median, ceiling and average are unchanged); only which of his good and bad weeks line up with his teammates' and opponents' changes.
- Players in games nobody else is in keep exactly today's draws, and swapping one player only changes draws for players in his game, so start/sit comparisons stay paired.
- Tests: [packages/engine/test/linkedPlayers.test.ts](../../packages/engine/test/linkedPlayers.test.ts) (off by default changes nothing; a QB + WR + TE stack widens the range but keeps the average; facing your own QB's opponent's defense narrows it; finished games stay fixed).

## How it was tested (no peeking)

- 300 finished Sleeper leagues per season, 2021-2025 (8-14 teams, 1 QB, not best ball), found by walking out from JandO's managers (`research/start-sit/crawl.py`). Every regular-season matchup once: **109,623 matchups**.
- Both teams' **actual starters**, Sleeper's projections rescored in the league's scoring, 10,000 simulated weeks each, with players on their own (today) and linked (new). Graded on who actually won.
- **The links used for a season were measured without that season's games** (e.g. 2023 used links from 2021, 2022, 2024, 2025).
- Script: [apps/web/scripts/backtest-linked-players.ts](../../apps/web/scripts/backtest-linked-players.ts). Output: [research/linked-players/results/win-odds-2027-01-02.json](../../research/linked-players/results/win-odds-2027-01-02.json).

| Season | Matchups | Brier, today | Brier, linked | Change (x 100,000) | Calibration miss, today | linked |
|---|---|---|---|---|---|---|
| 2021 | 22,747 | 0.22135 | 0.22129 | -6.2 ± 2.3 | 5.07% | 5.02% |
| 2022 | 21,992 | 0.20099 | 0.20099 | +0.1 ± 2.1 | 0.83% | 0.83% |
| 2023 | 19,116 | 0.18890 | 0.18887 | -3.0 ± 2.3 | 0.82% | 0.76% |
| 2024 | 22,859 | 0.21201 | 0.21199 | -2.3 ± 1.9 | 0.88% | 0.83% |
| 2025 | 22,909 | 0.21314 | 0.21316 | +2.3 ± 1.8 | 0.49% | 0.51% |
| **All** | **109,623** | **0.20794** | **0.20793** | **-1.8 ± 0.9** | **1.17%** | **1.18%** |

Log loss: 0.5996 today vs 0.5995 linked. Matchups with 2+ strong links (36,414): -2.9 ± 2.1. Calibration miss = average gap between predicted and actual win rate across 10 bands of predicted chance, weighted by matchups.

**Start/sit lineups (2024-2025, every 5th team-week, 18,440 team-weeks, 2,000 sims):** with links, the advice picked a different lineup in 173 (0.9%). Those lineups won 87 times, the same as today's (87), and scored 0.9 points a week less. As Nick expected, it changes very few lineups, and not for the better. Output: [research/linked-players/results/lineups-2027-01-02.json](../../research/linked-players/results/lineups-2027-01-02.json).

## Side finding (not part of this change)

Today's win odds are already well calibrated in 2022-2025 (off by under 1 point on average). They are a little too sure at the extremes: matchups given 5% won 6.6% of the time, and those given 95% won 93%. 2021 is the outlier (5% miss, too sure everywhere), probably because Sleeper's stored 2021 projections were rougher. That would be a separate, small change to test if it's ever wanted.

## Limits

- Links are measured in half-PPR and on Sleeper's projections; leagues with other scoring use the same table.
- One link per pair type. It doesn't know a team's WR1 from its WR3, or a pass-heavy team from a run-heavy one. With the whole effect this small, a finer table wouldn't change the verdict.
- Regenerate: see [research/linked-players/README.md](../../research/linked-players/README.md). Raw Sleeper numbers stay on the machine that fetched them.
