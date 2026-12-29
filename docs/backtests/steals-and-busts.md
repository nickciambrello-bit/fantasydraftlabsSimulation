# Steals and busts: who beat ADP by 12+ spots, and does it help next year's draft?

Run 2026-12-28, after the 2026 fantasy season. Code and raw output: `research/steals-busts/`. App: Draft > Prep > Last draft review, and the `draft_review` Claude tool.

## Definitions

- **ADP rank**: Sleeper's season half-PPR ADP order.
- **Finish rank**: the hindsight re-draft order. Points (weeks 1-16, half PPR) above a replacement-level player at his position (the best player left once all 12 teams fill QB, 2 RB, 3 WR, TE, FLEX), ranked across positions, so QBs and WRs share one list like ADP. Finishes past 250 count as 250.
- **Steal**: finished 12+ spots better than ADP rank. **Bust**: 12+ spots worse. QB/RB/WR/TE only (kickers and defenses are drafted last and "beat ADP" by default).
- Checked the same way with position ranks (RB14 drafted as RB36 = +22): same story, fewer players clear the bar (2026: 23 steals, 71 busts).

## JandO's 2026 draft board (168 QB/RB/WR/TE with an ADP)

| | Steals | Busts | Within 11 spots |
|---|---|---|---|
| Players | 40 | 95 | 33 |
| Missed 4+ games | 8% | 62% | 15% |
| From rounds 1-3 | 2 | 19 | 15 |

Biggest steals: Matthew Golden (ADP 118, finished 19), Emmett Johnson (176 -> 68), Khalil Shakir (151 -> 48), Brock Purdy (128 -> 30), Chuba Hubbard (80 -> 3), Isaiah Likely (108 -> 36), Dak Prescott (86 -> 22), Tony Pollard (77 -> 16).
Biggest busts: De'Von Achane, A.J. Brown, Lamar Jackson, Jeremiyah Love, Jalen Hurts, Terry McLaurin (all missed most of the season).

12 spots is a low bar: outside round 3, about 9 players in 10 miss or beat ADP by that much. Busts outnumber steals because undrafted waiver players (Jordan Love, Bryce Young, C.J. Stroud, Braelon Allen) take finish spots too.

## Which patterns hold up? (all players with ADP 1-200, 2020-2026)

Points scored vs the ADP price (what players at that positional ADP rank scored in other seasons), for players with the trait vs without:

| Trait (known on draft day) | Avg | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 | Same sign |
|---|---|---|---|---|---|---|---|---|---|
| Veteran coming off < 10 games | -25.7 | -27 | -35 | -38 | -29 | -29 | -1 | **-21** | 7/7 |
| Missed some time 2 seasons running (10-13 games last year, < 14 the year before) | -8.5 | -11 | +5 | -8 | -15 | -4 | -10 | -17 | 6/7 |
| Last-season pace 25%+ above price | +12.7 | +13 | +10 | +9 | +24 | +7 | +4 | +23 | 7/7 |
| Rookie, ADP 85+ | -6.4 | -2 | -10 | +3 | -9 | -14 | -14 | 0 | 6/7 |
| Rookie, ADP 1-84 | +5.6 | +44 | +22 | +6 | +11 | +16 | -1 | **-59** | 5/7 |
| Older (RB 28+, WR/TE 30+, QB 33+) | -2.1 | -2 | +3 | -10 | -1 | -3 | -9 | **+8** | 5/7 |
| QB with ADP 101+ | -5.1 | +29 | -41 | -37 | -31 | +25 | +21 | -3 | 4/7 |
| QB with ADP 1-60 | +0.2 | +37 | +7 | +27 | +5 | +16 | -51 | -41 | 5/7 |
| New team | -5.6 | +4 | -15 | -5 | -10 | +5 | +6 | -24 | 4/7 |
| New head coach | +4.1 | -6 | 0 | -4 | +4 | +19 | +20 | -6 | 4/7 |

- **Injuries cause most busts**, every season: 53% of all busts missed 4+ games vs 3% of steals. Only last season's missed time predicts it (44% of players coming off < 10 games got hurt again vs 28% of players who played 14+).
- **Steals come from the middle**: rounds 1-3 produced a steal 9% of the time, rounds 4-12 29%.
- 2026's standout types (old veterans, late QBs, early rookies busting) all flip from season to season.
- JandO only: players JandO managers took 5-15 picks before ADP beat their price in 4 of 5 seasons (+8 on average), while players who fell did a little worse. Small samples; noted, not used.

## Backtest against our draft formula

Replay of real drafts (bot in 2 seats of each draft, everyone else makes their real picks; graded on real weeks 1-14), 10,684 team-seasons from 5,330 Sleeper drafts 2022-2026. 2026 is new: 1,140 drafts crawled today, and none of the price fixes were fitted on 2026. Points per team-season vs the plain ADP bot:

| Draft value | vs ADP bot | Season 95% CI | 2022 | 2023 | 2024 | 2025 | **2026** |
|---|---|---|---|---|---|---|---|
| ADP + lineup need (no fixes) | +36.5 | +20 to +53 | +24 | +58 | +36 | +26 | +38 |
| **App today**: + half-strength price fixes (short season, late rookie) | **+39.8** | +22 to +57 | +31 | +59 | +42 | +21 | **+44** |
| Full-strength price fixes | +39.5 | +18 to +60 | +33 | +62 | +41 | +15 | +43 |
| Short-season fix only, full strength | +40.4 | +18 to +61 | +34 | +63 | +40 | +16 | +46 |
| App today + boost hot last-season pace | +34.9 | +14 to +55 | +29 | +54 | +31 | +12 | +46 |
| App today + dock "missed time 2 seasons running" (half) | +37.3 | +18 to +56 | +29 | +58 | +32 | +19 | +46 |
| same, full strength | +36.7 | +18 to +54 | +29 | +56 | +31 | +19 | +46 |

(Numbers are higher than the Dec 3 run, +27.5 / +29.1, because the market price curve now also learns from 2026 and the replay includes 2026's drafts.)

## Conclusions

1. **The current formula held up in a season it had never seen**: the short-season price fix was right again in 2026 (-21 points vs price) and the app's board beat plain ADP + need by about 6 points a team in 2026's real drafts.
2. **No ranking change.** Full strength and "short-season only" tie the current setting and lose 2025 badly; the two new ideas (hot last-season pace, repeated missed time) look real player-by-player but cost points in the replay, mostly because they overlap with ADP and the existing fix.
3. **What changes in the app is draft prep, not rankings**: a "Last draft review" page (and Claude tool) with the league's steals and busts, round counts, the best undrafted players, and the lessons above with their track records.
4. Next season: re-run this after the 2027 draft with the app's own draft-day snapshots (projection_snapshots) so ADP has no late-preseason head start.

## Follow-up: keeper option value (JandO rules)

Idea: in a keeper league a late steal is worth more than his points, because he can be kept next year at the round he was drafted. Sleeper ADP is set by redraft leagues, so it can't price that.

- Player level (2020-2025, next year's ADP vs the round he cost): rookies carry about 3x the keeper surplus of veterans in every round (14-25 vs 5-7 season points above replacement, 6 of 6 seasons), and 34% of rookies became a keeper worth 20+ points vs 13% of veterans. Young veterans (24 or under) also beat older ones 6 of 6 seasons. Code: `research/steals-busts/keeper.py`.
- Replay (`keeper_replay.py`, 1,714 real 12-team drafts 2022-2025, graded on this season + next season's best keeper surplus under JandO rules, keeper bonus fitted on other seasons):

| Draft value | vs app today (total) | 2022 | 2023 | 2024 | 2025 | Of which keeper value |
|---|---|---|---|---|---|---|
| + keeper bonus x0.5 | +9.6 | +37 | -6 | -5 | +8 | +1.1 |
| + keeper bonus x1.0 | +9.2 | +35 | -9 | -6 | +13 | +2.2 |

Not shipped: the keeper value it adds is only 1-2 points, because a normal draft already leaves every team a keeper worth about 50 points, and one keeper slot means a second good candidate is worth nothing. The rest of the gain is this-season noise that comes from one season (2022).

## Follow-up: does counting waivers change the draft advice?

Every earlier replay graded the drafted roster with no waiver pickups, which could unfairly punish thin benches and late fliers. `waiver_replay.py` re-plays 2,247 real 12-team drafts (2022-2026) and then a season with waivers for all 12 teams under one rule with no hindsight: each week, in random order, a team may add the free agent with the best last-3-weeks scoring if he beats its weakest droppable QB/RB/WR/TE's season average by 2+ points (top-48 ADP players are never dropped; one QB and one TE always kept). Waivers added about +20 to +35 points per team. Points per team-season vs the plain ADP bot (graded the same way):

| Draft value | No waivers | With waivers | Seasons ahead of app today (with waivers) |
|---|---|---|---|
| **App today** | +36.9 | **+30.2** (ahead of ADP 5/5 seasons) | - |
| No backup QB | +0.6 | +17.7 | 0/5 |
| No backup TE | +11.2 | +19.2 | 1/5 |
| No backup QB or TE | -25.3 | +6.1 | 0/5 |
| Rounds 10+: only rookies / 2nd-year players | -16.7 | -5.3 | 0/5 |
| Rounds 10+: only RBs | -45.8 | -7.4 | 0/5 |

Waivers shrink the formula's edge a little (+37 -> +30) but it holds every season. The bench ideas look much less bad once waivers are counted, but none beat today's build: backups still cover byes and injuries better than the waiver wire does. No change to draft advice. Caveat: real managers' waiver play (FAAB, news-driven adds) is better than this simple rule, so waivers may matter somewhat more than shown.

## Follow-up: can we spot the Hubbard / Golden / Bucky Irving types before the draft?

"Breakout" = drafted outside starter range at his position (QB/TE 13+, RB 25+, WR 37+, ADP top 200) and finished as a starter (650 players 2020-2026, 23% broke out). `breakout.py`: leave-one-season-out logistic models vs a model that knows only position and positional ADP rank.

| Model | AUC (avg of 7 seasons) | Better than ADP-only | Breakouts in its top 15 per season |
|---|---|---|---|
| ADP only | 0.680 | - | 5.1 |
| + last-season usage share (targets/carries/attempts) + short-season flag | 0.704 | 6 of 7 seasons | 5.6 |
| + 11 more draft-day clues (age, draft capital, vacated targets/carries, depth chart, team pecking order, new team/coach, ...) | 0.696 | 4 of 7 | 6.1 |

The only steady clue is last season's usage share (a player who already earned targets/carries), and the app's board already flags WRs who earn targets. Used as a price adjustment in the 4,203+1,140-draft replay it cost points (+34.5 and +20.3 vs today's +39.8). The 2026 examples weren't findable: by these odds Golden ranked 12th of 34 WRs (same as ADP), Bucky Irving (2024) 34th of 36 RBs.

**What does find them: weeks 1-3.** Players drafted outside starter range who score inside it over weeks 1-3 finished weeks 4-16 as starters 48% of the time vs 17% for the rest, every season (38%-57%), and 45% of eventual breakouts were already there by week 3 (Hubbard RB9, Golden WR12, Purdy QB2). AUC for weeks 4-16: weeks 1-3 points 0.72 vs preseason 0.65-0.67 (`early.py`). The tool belongs in-season (pickups and trades), not on the draft board.

## Follow-up: the "next Bucky / Golden / Watson / Hubbard" profile

Players drafted outside the top 12 at their position (RB/WR 13th-48th, TE 13th-24th) who finished top 12: 88 of 588 in 2020-2026 (15%; 23% for the 13th-24th taken, 12.5% for 25th-36th, 5% for 37th-48th). `top12.py`; hit rates compared with players of the same position and price.

| Clue (known in late August) | Hit rate | Same-price players | Seasons better | Points vs price |
|---|---|---|---|---|
| #1 on the depth chart, not on a new team, didn't miss 8+ games last year | 23% | 18% | 7/7 | +8 (6/7) |
| NFL 1st-round pick in his first 3 seasons | 20% | 14% | 6/7 | +8 (5/7) |
| Not #1 on the depth chart | 9% | 12% | 1/7 | -4 |
| Veteran on a new team, or coming off < 10 games | 9% | 14% | 2/7 | -15 |
| Rookie / age 24- / 2nd-year / team lost 30%+ of targets or carries / big usage share / strong 2nd half / new coach | about the same as price | | 1-4/7 | |

70% of the hits were #1 on their depth chart. Turned into a 5% price bump in the replay, it cost points (+27.5 vs today's +39.8; with a new-team penalty too, +26.6): about half of all mid-round players fit the profile, so bumping them makes the bot reach all over the board. Use it as a tie-breaker between players at about the same price, not as a reason to reach.
