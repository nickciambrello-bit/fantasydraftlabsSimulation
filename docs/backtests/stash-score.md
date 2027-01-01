# Stash score: is a backup RB worth a roster spot for his upside?

Run 2027-01-01. Code: `research/stash/` (data build + odds fit), `apps/web/scripts/backtest-stash.ts` (replay),
`apps/web/scripts/stash-model.ts` (the score). Raw output: `research/stash/results/`.
App: **unchanged. The Stash tab failed its pass bar, so it was not built.**

## The question

The Waivers ranking (`rankPickups`) only counts projected points a player adds to your starting lineup, so a backup RB
one injury away from a big role scores about 0 and never shows on the "All" list. The idea: rank backups by

> chance the starter sits × points the backup would add to your lineup if he does, minus the player you'd drop

and show them on a "Stash" tab. It ships only if it beats both the current ranking and "just add the top available
backup RB" (the backup behind the best starter) on real results, in at least 4 of the 5 seasons 2021-2025 and in 2026,
by more than luck. Its odds also have to beat a flat "average backup" guess.

## How the score works

For each of the next 6 weeks: `chance × points added if the starter sits + (1 − chance) × points added if he plays`.

- **Chance the starter sits** (research/stash/build.py): every NFL team-week 2018-2026. RB1 and RB2 come from that
  week's depth chart (nflverse; for 2025-26, the last daily snapshot before the Wednesday of that week). The starter's
  state comes from the previous week: *healthy*, *listed* (Questionable) or *missed* (didn't play, or Doubtful/Out).
  The job "opens" when the starter doesn't play a game (injury, benching, trade or release). Only real starters count
  (latest Sleeper projection 6+ half-PPR points). **This week is always 0**: this week's projections already know whether
  he plays (a backup whose starter is out already projects high), so upside only counts for the weeks after.
- **Points if he sits**: backups scored on average **0.62-0.68 × the starter's projection** in those games, depending on
  the seasons used (0.68 for the 2026 test).
- Walk-forward: the odds used to test season S come only from seasons before S.

Odds by weeks ahead (fit on 2018-2025, used for 2026):

| Starter now | 1 week | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| Healthy | 11% | 14% | 15% | 17% | 18% |
| Questionable | 16% | 15% | 20% | 20% | 19% |
| Missed last week / Doubtful / Out | 31% | 27% | 20% | 18% | 15% |

## Results

### 1. The odds are honest, but barely better than a flat guess

Out of sample, the predicted chance matches what happened (healthy starters: 11/14/16/17/18% predicted vs
11/14/16/17/18% real). But knowing the starter's injury status adds almost nothing over one flat rate (about 16% a week):

| Test season | Brier, our odds | Brier, flat rate |
|---|---|---|
| 2021 | 0.1788 | 0.1793 |
| 2022 | 0.1250 | 0.1257 |
| 2023 | 0.1162 | 0.1157 |
| 2024 | 0.1264 | 0.1263 |
| 2025 | 0.1111 | 0.1134 |
| 2026 | 0.1253 | 0.1259 |

Better in 4 of 6 seasons, by less than 1%. That isn't "clearly better" than a flat guess.

Note: weeks chain together (one injury costs several games), so the chance he sits *at least once* in 5 weeks is lower
than multiplying the weekly odds suggests (about 35% real vs 58%). The score only adds up weekly points, so this doesn't
skew it, but any "% chance" shown to a user would have to be fit directly.

### 2. Stash picks lose to the current ranking every season

About 1,200 real Sleeper leagues (200 a season, 2021-2026), 148,000 team-weeks. Each week, each method picks one free
RB for each team. Each pick is graded on that team's real roster over the next 6 weeks (to the end of the regular
season), with the pickup added, the same cheapest drop for all three methods, the lineup set by that week's
projections, and real points scored in the league's own scoring. The numbers are points added over the 6 weeks, and the
range is the 90% range from resampling leagues.

| Season | Team-weeks | Stash vs current ranking | Stash vs top backup RB |
|---|---|---|---|
| 2021 | 27,184 | −0.42 (−0.83 to −0.12) | +1.62 (+1.18 to +2.24) |
| 2022 | 27,242 | −0.81 (−1.11 to −0.57) | +1.97 (+1.73 to +2.21) |
| 2023 | 22,572 | −0.91 (−1.08 to −0.79) | +8.67 (+7.54 to +9.88) |
| 2024 | 28,591 | −0.32 (−0.45 to −0.23) | +0.50 (+0.40 to +0.67) |
| 2025 | 27,144 | −1.18 (−1.37 to −1.01) | +1.48 (+1.15 to +1.88) |
| **2026 (held out)** | 15,162 | **−1.28 (−1.44 to −1.04)** | **+3.23 (+2.65 to +3.82)** |

The Stash score beats "just add the top backup" 6 of 6 seasons, but **loses to the current ranking 6 of 6 seasons**,
by about 0.8 points per 6-week stretch overall. **Fail.**

### 3. Even when nothing on waivers helps, it still loses

The case the tab was meant for: weeks when no free RB adds any projected points (so the "All" list shows none). There
the current ranking's top RB is just the highest-projected one left. Stash still lost every season (−0.40 to −2.02),
and was about level with "top backup" (ahead in 5 of 6 seasons, behind in 2026).

## Why it fails

- A backup only helps when his starter sits *and* he beats what you'd otherwise start. The weekly chance is ~11-18%,
  and when it hits he scores ~0.64 × a starter, which often isn't much more than your FLEX.
- The RB the current ranking picks has a real projection and chips in a little most weeks (bye weeks, your own
  injuries). Small steady value beat rare upside in every season.
- The backups still free in real leagues are the ones managers already passed on, and their odds barely differ from a
  flat rate, so there is little edge to find.

## Limits

- Graded over the regular season only (the crawled leagues' rosters stop there), so a stash that pays off in the fantasy
  playoffs isn't counted. Playoff plan's handcuffs already cover that case for RBs you start.
- Future weeks use that week's projection (future-week projections as they stood at the time aren't stored).
- No waiver competition: every method gets its pick.
- Depth charts are nflverse's; the live app would use Sleeper's. Sleeper's stored projections are final pregame copies.

## Decision

Nothing shipped. The Waivers page and its ranking are unchanged. Handcuffs stay in Playoff plan as they are.

## Re-running

```
python3 research/stash/crawl_seasons.py 2021 200        # one per season, 2021-2026 (writes research/start-sit/data/)
python3 -I research/stash/build.py NFL_DIR SLEEPER_DIR /tmp/stash
STASH_DIR=/tmp/stash SLEEPER_STATS=/tmp/slp ROWS_OUT=/tmp/stash/rows_2021.json \
  pnpm --filter @fantasy-labs/web exec vite-node scripts/backtest-stash.ts -- 2021
```

NFL_DIR holds the nflverse release files (`depth_charts_Y`, `injuries_Y`, `stats_player_week_Y` saved as `stats_Y`,
`games.csv`) and dynastyprocess `db_playerids.csv` as `ids.csv`. SLEEPER_DIR holds Sleeper's `players.json`,
`proj/p_Y_W.json` (RB projections 2018-2020) and `stats_Y_W.json` (weekly stats 2021-2026).
`VARIANT=backups` ranks only backups instead of every free RB (with upside counted for backups); on a 2022 check it came out about the same (−0.49 vs −0.51 against the current ranking).
