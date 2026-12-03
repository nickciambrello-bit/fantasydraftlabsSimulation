# Pre-draft dossier: backtest on 4,203 real Sleeper leagues + 7,200 simulated drafts

Run 2026-12-03. Code and data: `research/many-leagues/` (crawl.py, replay.py, sim.py, common.py; data/ is anonymised: no user, league or team ids).

## What was tested

Each "dossier" is one way of valuing players that a drafting bot follows. Teams are graded on what their players really scored (best weekly lineup, weeks 1-14, no waivers or trades). Effects are points per season against a bot that just takes the best player by Sleeper preseason ADP.

| Dossier | Meaning |
|---|---|
| ADP | best available by ADP (positions capped; K/DEF last) |
| market + VORP | points a player at that positional ADP rank scored in *other* seasons, minus replacement level |
| market + need | same, but values what the player adds to *my* starting lineup (bench at 30%) |
| + next-pick availability (VONA) | also weighs who at the same position will still be there at my next pick |
| + age | years-in-league discount (RB 6+, WR 9+, TE 10+, QB 14+) |
| + last season | 25% blend of last season's points per game |
| projections | Sleeper week 1-3 projections (**leaky**: published after most drafts) |
| projections/market blend | 50/50 |

Two tests:

1. **Real-league replay** (approach 1): 4,203 real Sleeper snake drafts 2022-2025, crawled outward from JandO's members (8-14 teams, redraft or keeper, standard-ish scoring, 1QB and superflex). In each league two random seats were handed to the bot; the other managers made their real picks. 8,404 team-seasons.
2. **Simulated leagues** (approach 2): 12-team half-PPR (JandO's setup), seasons 2020-2025, 600 drafts per season per opponent style (3,600 each). Opponent bots draft from their own noisy ADP board, calibrated on the 4,203 real drafts (spread 8.6 + 0.09 x ADP picks; position leans of ±1-3 picks), or "JandO-style" (spread 17 + 0.1 x ADP; RB -18, WR -9, TE -5, QB +5 picks). Every strategy faces the same opponents and slot (paired).

## Two kinds of confidence interval

Thousands of leagues remove the noise of draft slot and opponents, but every league in a season shares the same player outcomes (one Christian McCaffrey injury hits every league). So:

- **naive 95% CI** treats every league as independent (too optimistic).
- **season 95% CI** treats each season as one data point (honest; only 4 seasons in the replay, 6 in the sims).

The season CI is the one to trust.

## Results: real-league replay (8,404 team-seasons, 2022-2025)

| Dossier | vs ADP bot (pts/season) | season 95% CI | 2022 / 2023 / 2024 / 2025 | beats ADP bot |
|---|---|---|---|---|
| Real managers | **-136** | -184 to -87 | -176 / -117 / -108 / -141 | 24% |
| market + VORP | +25 | +8 to +41 | +16 / +25 / +38 / +18 | 56% |
| **market + need** | **+28** | **+4 to +53** | +8 / +30 / +32 / +44 | 57% |
| market + need + VONA | +20 | -17 to +58 | -1 / +2 / +44 / +37 | 55% |
| ... + age | +9 | -46 to +65 | -3 / -34 / +36 / +39 | 52% |
| ... + last season | -18 | -174 to +134 | n/a / +51 / -45 / -65 | 44% |
| projection/market blend (+age, VONA) | +89 | +22 to +161 | +52 / +129 / +56 / +130 | 71% |
| projections (+age, VONA) | +131 | -109 to +383 | +56 / +310 / -33 / +215 | 72% |
| perfect hindsight | +650 | | | 100% |

Average share of the other teams outscored: real managers 50%, ADP bot 69%, market + need 73%.

## Results: simulated leagues (half-PPR, 2020-2025), vs the market + VONA + age bot

| Change | Public-style opponents | season 95% CI | JandO-style opponents | season 95% CI |
|---|---|---|---|---|
| plain ADP | +45 | -4 to +93 | +40 | -39 to +119 |
| market + need (no VONA, no age) | +41 | +11 to +71 | +35 | -36 to +106 |
| market + VONA (no age) | +7 | 0 to +14 | +8 | -3 to +19 |
| + last season | -15 | -54 to +25 | -9 | -50 to +33 |
| Zero-RB (no RB rounds 1-4) | -15 | -35 to +6 | **-32** | **-56 to -8** |
| Robust RB (RB in rounds 1 and 2) | +20 | -38 to +78 | **+54** | **+17 to +92** |
| Hero RB (only one RB rounds 1-6) | -8 | -28 to +13 | -9 | -16 to -2 |
| Early QB (QB by round 3) | 0 | -13 to +14 | -10 | -25 to +5 |
| Late QB (no QB before round 8) | +27 | -17 to +70 | +17 | -47 to +82 |
| Early TE (TE by round 3) | **-20** | **-39 to 0** | -22 | -45 to +1 |
| projection/market blend | +146 | +39 to +254 | +130 | +31 to +229 |
| projections | +212 | -13 to +437 | +209 | -18 to +436 |

## What it means

1. **ADP is the backbone, and it beats real people.** Across 4,203 leagues an ADP bot beat the real manager in the same seat 76% of the time, by 136 points a season (about 10 a week). JandO's own figure (+142, 92%) was not a fluke.
2. **Lineup-need math on top of ADP helps a little, for real:** +28 points a season (CI +4 to +53), positive in all 4 seasons. In the sims it was a wash against ADP (-4) but clearly better than adding VONA/age (+41). Treat it as a tie-breaker, not a headline.
3. **Next-pick availability (VONA) did not help** as a value adjustment in either test (-8 replay, -27 to -33 in the sims vs need alone). Show the % chance as information, don't bake it into the value.
4. **The age discount did not hold up** (JandO-only had +21 ±14). On 4,203 leagues it was -11 vs no discount and negative in 2023; in sims -7 to -8. Drop it from the value number.
5. **Last season's points hurt** again (replay -38 vs market + VONA, sims -9 to -15). Leave them out.
6. **Roster templates:** Zero-RB and early TE lose; early QB is neutral. In JandO-style leagues, where managers reach for RBs, taking RBs in rounds 1-2 was worth about +54 a season (CI +17 to +92). That's the one JandO-specific strategy finding.
7. **Projections are where the upside is, but still unproven.** Week 1-3 projections (+131 to +212) and the projection/market blend (+89 to +146, CI above zero in both tests) look strong, but these projections were published after most drafts, so they're upper bounds. This is the reason to build our own projections and save draft-day snapshots.

## Limits

- Player outcomes: only 4 (replay) or 6 (sims) seasons. Sleeper's API returned almost no leagues from 2019-2021, and 2019 has no ADP.
- Crawled leagues are friends-of-friends of JandO (mostly 10-12 team PPR redraft), not a random sample of Sleeper.
- Scoring rebuilt from Sleeper's standard points + receptions + passing TDs; leagues with TE premium or odd yardage scoring were skipped.
- No waivers, trades or in-season management. Keepers are taken from Sleeper's flags (incomplete).
- Opponent bots are simple (noisy ADP + position lean), not the app's full opponent-pick model.

Reproduce: `python3 research/many-leagues/replay.py research/many-leagues/data out.json --seasons 2022,2023,2024,2025` and `python3 research/many-leagues/sim.py research/many-leagues/data sim.json --seasons 2020,2021,2022,2023,2024,2025 --sims 600 --rec 0.5`.
