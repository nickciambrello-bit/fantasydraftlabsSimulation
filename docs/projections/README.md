# Our own projections (v1, December 2026)

Code: [`packages/projections`](../../packages/projections). Sources, terms and what changes to go public: [data-sources-and-going-public.md](data-sources-and-going-public.md). Raw results: [`results/`](results/).

## What it is

Season-long and weekly fantasy projections built only from free public data (nflverse), costing nothing to run. A GitHub Actions workflow ("Projections") rebuilds them every day from June through January and commits `packages/engine/data/our-projections.json`, which the app and the daily snapshot read.

### Season model (best-practice recipe, all learned from 2015 onward)

1. **Opportunity first.** For each player, predict pass attempts, carries and targets per game from his last three seasons (games-weighted, so one injury year doesn't erase a good player), his share of team volume, depth-chart spot, age, draft pick, whether he changed teams, whether his team changed head coach, how much volume his team lost or added, and his quarterback's passing efficiency. Gradient-boosted trees, one per position and stat.
2. **Team check.** A team's projected targets/carries/attempts are scaled toward a realistic team total, so a crowded receiver room shares the targets and a vacated one gets them.
3. **Efficiency, regressed to the mean.** Yards, catches, touchdowns and fumbles per opportunity are the player's own rates shrunk toward his position's average. Touchdown rates are shrunk hardest, because they're mostly noise.
4. **Games.** Expected games from history, age and position.
5. **Ranges.** Floor and ceiling (10th and 90th percentile) come from how far real seasons landed from our projections in past seasons, by position and projection tier.

Everything is output as the engine's three-part line ([standard points, receptions, passing TDs]) so it works for any league's scoring.

### Weekly model

Starts from the preseason per-game projection, updates it with the season so far (recent games weighted more), then adjusts for this game: the Vegas implied team total, the opponent's points allowed to the position, home/away and the official injury report. Weekly floors/ceilings come from a held-out season's misses.

## How it was graded (no peeking)

- Every season 2018-2025 was projected using only earlier seasons (and the start-of-season roster and depth chart).
- Every week 2021-2025 was projected using only earlier weeks plus pregame information.
- The draft value was tested in the same 4,203-league Sleeper draft replay as the dossier (8,404 team-seasons, 2022-2025).

## Results

### Season projections vs the market (half-PPR, players with ADP 1-200, 2020-2025)

| Projection | Mean miss (pts) | Correlation | Rank correlation within position |
|---|---|---|---|
| Ours | 54.7 | 0.608 | 0.392 |
| Market (ADP) | 51.6 | 0.645 | 0.496 |
| 50/50 blend | 51.7 | 0.650 | 0.468 |
| Simple "last 3 years' points per game" | 66.4 | 0.485 | 0.338 |

Ours is far better than a simple stats baseline but still a bit behind ADP, mainly at QB and TE. Two caveats tilt this toward the market: Sleeper's ADP is a late-preseason snapshot (it already knows training-camp news and injuries), and ADP reflects thousands of people who read every expert. Our model only reads box scores.

### Draft replay (4,203 real leagues, points per season vs the plain ADP bot)

| Draft value | vs ADP bot | Season 95% CI | 2022 / 2023 / 2024 / 2025 |
|---|---|---|---|
| ADP + lineup need (current dossier) | **+27.5** | +4 to +53 | +8 / +30 / +32 / +44 |
| ADP order reshuffled 25% toward our projections, then priced like ADP | +31.6 | -12 to +73 | +26 / +23 / +68 / +5 |
| 25% ours, 75% ADP-price blend | +4.4 | -81 to +87 | +58 / -68 / +22 / -1 |
| Our projections alone | -87.8 | -217 to +32 | +3 / -151 / -59 / -162 |

**Bottom line for drafting:** keep the dossier's value as ADP + lineup need. Our projections are best used as a tie-breaker inside a position (the reshuffle row ties the current dossier: +4 points, well inside the noise). On their own they lose to ADP, mostly by underrating stars coming off injury or suspension and by not knowing rookie landing-spot hype.

### Weekly projections (19,438 player-weeks, 2021-2025)

| Projection | Mean miss (pts per week) | Correlation |
|---|---|---|
| Preseason projection only | 5.17 | 0.514 |
| Season-to-date average (shrunk) | 4.90 | 0.565 |
| **Our weekly model** | **4.83** | **0.582** |

Better than both simple methods at every position.

**Update (Dec 4, 2026): head-to-head with Sleeper.** [docs/backtests/weekly-projections.md](../backtests/weekly-projections.md). Sleeper's weekly projections beat ours on their own, but a blend that is mostly Sleeper (20-35% ours) beat Sleeper in all 5 seasons, and the app now uses that blend for the current week, with calibrated floor / median / ceiling.

## What the app does with it now

Season numbers: nothing changes in the app yet (standing rule: only switch when before/after accuracy says so). Weekly numbers: since Dec 4, 2026, the current week's projection everywhere in the app and the Claude connector is the Sleeper + ours blend ([results](../backtests/weekly-projections.md)).

- `our-projections.json` is rebuilt daily and exposed in the engine (`ourSeasonPoints`, `ourWeekPoints`, `ourSeasonRange`).
- The daily cron saves Sleeper ADP, Sleeper projections and ours into the private `projection_snapshots` table every day (preseason: season numbers; in season: this week's numbers). Needs `supabase/projection-snapshots.sql` run once.
- From the 2027 draft on, every draft can be graded against numbers that existed the day before it. That settles the ADP-leak question for good.

## Ideas for v2 (all free)

1. Player-level injury history and "returning from injury" flags, the biggest miss today.
2. Rookie priors from college production (free cfbfastR data) plus draft capital and landing spot.
3. Team-level projections first (Vegas season win totals, offensive pace and pass rate), then players as shares of the team.
4. Snap counts and route participation (nflverse snap counts; FTN charting data where licensed).
5. Re-test once a full season of draft-day snapshots exists.
6. Last-season usage signals (TD rate, first downs and yards per team pass attempt, aDOT): tested Dec 4, 2026, better season numbers but slightly worse weekly; built in, switched off ([market-signals.md](../backtests/market-signals.md)).
