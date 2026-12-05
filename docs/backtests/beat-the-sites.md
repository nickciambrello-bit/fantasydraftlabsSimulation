# Are we more accurate than Sleeper, ESPN and Yahoo? (Dec 5, 2026)

**Question.** Can we honestly say our projections and draft rankings beat the defaults on Sleeper, ESPN and Yahoo, and that people should draft with ours?

**Answer in short.**

1. **Weekly projections: yes, slightly, against both Sleeper and ESPN.** On the same 19,126 player-weeks of 2021-2025, the app's weekly numbers (Sleeper + our model) missed by 6.23 points per player-week, ESPN's by 6.29 and Sleeper's by 6.28. That is about a 1% smaller miss. Season by season: better than Sleeper in all 6 seasons 2021-2026 (2026 is a dead heat: 6.267 vs 6.268) and better than ESPN in 4 of 6 (ESPN was better in 2021 and 2024).
2. **Drafting: our draft board wins, but not because our player order beats ESPN's.** In replays of 8,404 real Sleeper draft seats, our board beat drafting straight down the ADP list in every season 2022-2025 (+27.5 points over weeks 1-14), and beat the real person in the same seat 81% of the time (+163 points). But when we gave ESPN's own preseason projections the same lineup logic, they did about as well as our board on average (+32 vs +28 in 2022, 2024, 2025) and better in 2 of those 3 seasons. ESPN's preseason projections also ordered players within a position better than both Sleeper's ADP and our own model.
3. **Yahoo: we can't test it.** No archive of Yahoo's past projections or rankings is reachable. FantasyPros keeps Yahoo's past ADP behind a sign-in wall, and Yahoo's own pages are live-only.
4. **What we changed.** Nick chose to add ESPN as a third weekly source: the current week's number is now Sleeper + ours + ESPN (6.232 -> 6.209 on 2021-2025, 6.267 -> 6.248 on fresh 2026 weeks), which beats both ESPN and Sleeper in every season tested. The daily snapshot now also saves ESPN's projections and ESPN's default draft ranks every day (preseason and in season), because ESPN overwrites its preseason numbers during the season. From the 2027 draft on we can grade "draft with ours" against ESPN's actual default ranks, which is the test these claims really need.

Code: [research/benchmark/](../../research/benchmark/). Raw tables: [research/benchmark/results/](../../research/benchmark/results/).

## What data we could get

| Source | Weekly projections | Preseason projections | Default draft ranks / ADP |
|---|---|---|---|
| Sleeper | 2021-2026 (its public feed) | Only a late-season copy (not usable: it knows the season) | ADP from 4,203 real leagues' drafts, 2022-2025 |
| ESPN | 2019-2026 (its public feed; 2023 week 1 missing) | 2019-2022, 2024, 2025 (2023 and 2026 already overwritten) | Not usable: the stored ranks are from later in the year, not draft day |
| Yahoo | Not available | Not available | Behind FantasyPros' sign-in wall; no other archive |
| Ours | Rebuilt 2021-2026, each season trained only on earlier seasons | 2018-2025, same rule | Our board = ADP + lineup need |

Checks that the stored ESPN and Sleeper numbers weren't rewritten after games: in weeks a player boomed, each site's projection was only a little above the previous week's (ESPN 1.07x, Sleeper 1.06x, ours 1.10x; ours can't leak, so this is normal). Injured stars keep full preseason projections in ESPN's stored season numbers (for example McCaffrey 2024, Barkley 2020), so those are true preseason numbers.

## Weekly projections (half-PPR)

Graded on every player-week that all three sources projected, where the player played and wasn't ruled out on Friday's report. Out of sample: our model for each season was trained on earlier seasons, and the blend weights were fitted on the other seasons.

| Projection | Typical miss 2021-2025 | Start/sit pairs right | 2026 weeks 1-13 (fresh) |
|---|---|---|---|
| ESPN | 6.293 | 62.57% | 6.280 |
| Sleeper | 6.277 | 63.29% | 6.268 |
| Ours alone (model only) | 6.366 | 62.30% | 6.491 |
| **App (Sleeper + ours)** | **6.232** | **63.46%** | **6.267** |
| Try: Sleeper + ESPN + ours | 6.209 | 63.53% | 6.248 |

| Season | ESPN | Sleeper | App | App beats ESPN | App beats Sleeper |
|---|---|---|---|---|---|
| 2021 | 6.250 | 6.367 | 6.285 | no | yes |
| 2022 | 6.189 | 6.182 | 6.115 | yes | yes |
| 2023 | 6.409 | 6.175 | 6.150 | yes | yes |
| 2024 | 6.293 | 6.323 | 6.315 | no | yes |
| 2025 | 6.327 | 6.334 | 6.294 | yes | yes |
| 2026 | 6.280 | 6.268 | 6.267 | yes | yes (tie) |

By position (2021-2025) the app is best at every position: QB 7.39 (ESPN 7.46, Sleeper 7.48), RB 6.44 (6.51, 6.46), WR 6.06 (6.11, 6.09), TE 5.16 (5.20, 5.21). Counting players who ended up sitting (scored 0) changes nothing: app 6.24, Sleeper 6.28, ESPN 6.30.

**Where we lose:** our model on its own is the worst of the four, and ESPN beat the app in 2021 and 2024. **Improvement tried:** adding ESPN as a third source (weights fitted leaving each season out) lowers the miss to 6.209 and beats the current app in 5 of 6 seasons, including the fresh 2026 weeks (6.248 vs 6.267); it would beat both ESPN and Sleeper in every season. **Switched on (Nick, Dec 5):** the app now blends ESPN in for the current week (weights QB 0.35 ours / 0.40 ESPN, RB 0.20/0.35, WR 0.25/0.35, TE 0.40/0.40, rest Sleeper; `packages/engine/data/weekly-blend.json` `espn_weights`, code `apps/web/lib/espnWeekly.ts`). If ESPN can't be reached, the app uses Sleeper + ours as before. Before going public or paid, check ESPN's terms for this use.

## Draft rankings

### Do the rankings put players in the right order?

Players Sleeper drafters took in the top 200 that every source ranked; real points = weeks 1-14, half-PPR. Seasons 2020, 2021, 2022, 2024, 2025.

| | Sleeper ADP | ESPN preseason projections | Our model |
|---|---|---|---|
| Order within each position (rank correlation) | 0.555 | **0.564** | 0.466 |
| Two same-position players going within 12 picks: preferred the one who scored more | 51.8% | **56.4%** | 52.7% |

ESPN's projections were the best at ordering players; ADP beat ESPN in 2 of 5 seasons; our model alone was last in every season. Note that our draft board does not use our model's order: within a position it follows ADP.

### Does drafting with it win more?

Real Sleeper drafts replayed: one seat is handed to a bot, the other managers make their real picks. Every bot sits in the same seat of the same draft (paired). Points = best lineup each week, weeks 1-14.

| Draft method | vs drafting in ADP order | 2022 | 2023 | 2024 | 2025 |
|---|---|---|---|---|---|
| **Our board (ADP + lineup need)** | **+27.5** (95% range +4 to +53) | +8 | +30 | +32 | +44 |
| ESPN's projections + the same lineup logic | +32 (average of 3 seasons) | -38 | n/a | +33 | +101 |
| ESPN's order within each position, our prices | +6 | -26 | n/a | +68 | -28 |
| 25-75% mixes of ESPN's projections into our board | +2 to +19 | -44 to -10 | n/a | -6 to +28 | +44 to +70 |
| Our model's projections + lineup logic | -88 | +3 | -151 | -59 | -162 |
| The real manager in that seat | -136 | -176 | -117 | -108 | -141 |

Our board vs the real manager in the same seat: +163 points over 14 weeks (about 12 a week), better 81% of the time, every season between +139 and +186. Its roster out-scored 73% of the league's other teams on draft value; the real managers' rosters 50%.

**Where we lose:** head to head with ESPN-projections-plus-our-lineup-logic, our board won 2022 (by 46), tied 2024 (-1) and lost 2025 (by 57). **Improvement tried:** mixing ESPN's projections into our board, at 25%, 50% and 75%, and reordering within positions toward ESPN. None beat the board as it is in more than one season, so the board is unchanged.

## Claims we can make (with the evidence)

1. "Across five NFL seasons (2021-2025, 19,000+ player-weeks), our weekly projections had a smaller average miss than both ESPN's and Sleeper's default projections." (Current app, with ESPN: 6.21 vs 6.29 and 6.28 points; table above.)
2. "In backtests, our weekly projections beat both ESPN's and Sleeper's in every season from 2021 to 2026." (Three-source rows: 2021 6.228 vs 6.250/6.367; 2022 6.108 vs 6.189/6.182; 2023 6.163 vs 6.409/6.175; 2024 6.270 vs 6.293/6.323; 2025 6.278 vs 6.327/6.334; 2026 6.248 vs 6.280/6.268.) Disclose that ours combines Sleeper's and ESPN's numbers with our model.
3. "In replays of 8,404 real fantasy drafts, teams drafted with our board out-scored drafting straight down the ADP list in every season from 2022 to 2025." (+27.5 points over 14 weeks; +8 to +44 per season.)
4. "In those same replays, our board out-drafted the real manager in that seat 81% of the time, by about 12 points a week." (+163 over weeks 1-14.)

Always add how it was tested ("backtested, half-PPR, each season predicted using only earlier information") and link to this page. Keep the size honest: the weekly edge is about 1%, about 0.05 points per player per week.

## Claims to avoid

- **"Our rankings are more accurate than ESPN's" or "draft with ours instead of ESPN's."** ESPN's preseason projections ordered players better than ADP and better than our model, and did as well as our board in the draft replay. We have no test against ESPN's actual default draft ranks yet.
- **Anything about Yahoo.** No Yahoo data was available to test against.
- **"Our own model beats Sleeper/ESPN."** The model alone loses to both. The winning weekly number is our model blended with Sleeper's.
- **Hiding that the weekly number uses Sleeper's and ESPN's projections.** It beats each of them by combining them with our model; say so.
- **"Most accurate projections in fantasy football,"** "X% more accurate" with a big number, or "#1". We didn't test FantasyPros, experts or paid sites, and the edge is about 1%.
- **Implying a big weekly edge.** Start/sit calls agree with Sleeper's almost every week (63.5% vs 63.3% of pairs right).
- **Before advertising publicly:** naming ESPN or Sleeper in a comparison is normally fine if it's true, but our tests read their numbers from feeds meant for personal use. Get a quick legal check (see [data-sources-and-going-public.md](../projections/data-sources-and-going-public.md)).

## What would make stronger claims possible

1. **Next draft season (2027):** the daily snapshot now saves ESPN's projections and default draft ranks next to Sleeper's ADP and ours, every day (`projection_snapshots`, sources `espn_proj` and `espn_rank`). After the 2027 season we can test "draft with ours vs draft with ESPN's default ranks" with numbers that existed the day before each draft.
2. **Yahoo:** needs a Yahoo developer app (free) to save Yahoo's projections and ranks daily the same way.
3. **Weekly:** with ESPN added as a third source (now live), "beat both ESPN and Sleeper in every season 2021-2026" is true in the backtest. Say "our weekly projections, which combine Sleeper's, ESPN's and our own model" so nobody feels misled.

## Reproduce

```bash
python research/benchmark/fetch_espn.py espn/ 2019 2026                    # needs lm-api-reads.fantasy.espn.com
python research/weekly/fetch_sleeper.py sl/sleeper-weekly.csv              # needs api.sleeper.app
curl -sL https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv -o ids.csv
curl -s https://api.sleeper.app/v1/players/nfl -o players.json
python packages/projections/scripts/backtest_season.py bt/
python packages/projections/scripts/backtest_weekly.py bt/season-preds.csv bt/
python packages/projections/scripts/build.py bt/out.json --all-weeks bt/this-season.csv
python research/benchmark/weekly_benchmark.py bt/weekly-preds-all.csv bt/this-season.csv sl/sleeper-weekly.csv \
  espn/espn-weekly.csv ids.csv players.json packages/engine/data/weekly-blend.json weekly.md
python research/benchmark/espn_to_replay.py espn/espn-season.csv players.json ids.csv espn-replay.json
python research/benchmark/draft_accuracy.py research/many-leagues/data espn-replay.json bt/own-projections.json draft-rankings.md
STRATS=adp,market:need,own:need,ownrank25:need,ownrank100:need python research/many-leagues/replay.py \
  research/many-leagues/data replay.json --seasons 2022,2023,2024,2025 --own espn-replay.json
```

Raw ESPN and Sleeper numbers stay on the machine that fetched them; only aggregate results are in the repo. `research/benchmark/fetch_fp_adp.py` (FantasyPros' archived ADP by site, including Yahoo) is kept for if we get FantasyPros access: without a sign-in it only returns the top 5 players.
