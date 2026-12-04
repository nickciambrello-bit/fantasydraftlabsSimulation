# Boom and bust odds, and risk tags

Run 2026-12-04. Code: `research/boom-bust/boom_bust.py` (odds and tag tests), `research/many-leagues/replay.py --attrs` (draft test). Raw output: `research/boom-bust/results/`. App: `packages/engine/src/projections/boomBust.ts`.

## The question

Can we predict which players boom or bust? If not, can we at least show the risk honestly, and do risk tags (age, injury history, new team, new head coach) help?

## Definitions

- **Season boom:** a top-12 finish at his position (top-6 for QB and TE, where leagues start one). Half-PPR, full regular season, so missed games count.
- **Season bust:** under half the points that players drafted at his spot (his positional ADP rank) scored in other seasons.
- **Week boom:** a top-12 week at his position (top-6 QB/TE). **Week bust:** under half his projection.
- **Risk tags:** age (QB 35+, RB 28+, WR/TE 30+ on Sept 1), injury history (missed 3+ games in 2 of his last 3 seasons; the free data has games played, not injury reports), new team (veterans), new head coach. For comparison: the board's existing "coming off a short season" flag and rookies.

## 1. Season odds from draft spot (932 player-seasons, ADP 1-180, 2020-2025)

Odds come only from position and positional ADP rank, fitted on the other seasons and graded on the held-out one.

| Outcome | Average odds | Happened | Brier (lower = better) | One flat rate | Predicted -> actual, by fifths |
|---|---|---|---|---|---|
| Boom | 21.5% | 21.5% | **0.136** | 0.169 | 6->4 / 10->11 / 15->12 / 23->24 / 53->57% |
| Bust | 15.2% | 15.2% | 0.127 | 0.129 | 7->11 / 12->10 / 15->12 / 19->20 / 24->23% |

Boom odds are well calibrated and clearly better than a flat rate. Bust odds are calibrated on average but barely beat a flat rate: busts (mostly injuries) hit everywhere in the draft at a similar rate (6% for the first RB, 27% for the 60th).

Examples (all seasons pooled): RB1 90% boom / 6% bust, RB12 30% / 15%, RB36 10% / 23%. WR12 28% / 10%. QB6 31% / 10%. TE6 30% / 7%.

## 2. Do risk tags change the odds?

Tagged players' actual rate minus their draft-spot odds, by season (percentage points). A tag counts only if it points the same way in 5+ of 6 seasons.

| Tag | Players | Boom gap | Same sign | Bust gap | Same sign |
|---|---|---|---|---|---|
| Age | 137 | -1.2 | 4/6 | +1.4 | 4/6 |
| Injury history | 182 | +1.7 | 3/6 | +2.7 | 3/6 |
| New team | 124 | -0.2 | 3/6 | +3.1 | 4/6 |
| New head coach | 203 | -0.6 | 3/6 | -2.6 | 3/6 |
| Coming off a short season (existing flag) | 95 | **-4.8** | **5/6** | **+8.1** | **5/6** |
| Rookie | 114 | 0.0 | 3/6 | +4.4 | 4/6 |

Only "coming off a short season" held: those players boomed less and busted about half again as often as their draft spot said. Age, injury history, new team and new coach flip from season to season. Held-out check (tag effects fitted on other seasons): adding all tags made the odds slightly worse (boom Brier 0.1362 -> 0.1372, bust 0.1274 -> 0.1288); adding only the short-season tag left them about the same (0.1363 / 0.1272).

## 3. Does drafting with them beat ADP? (4,203 real Sleeper leagues, 2022-2025, 8,404 seats)

Same replay as the earlier dossier tests: a bot takes a real seat, everyone else makes their real picks, and the team is graded on real weekly scores (best lineup, weeks 1-14, no waivers). Every factor is fitted on other seasons only.

| Draft value | vs ADP bot | Season 95% CI | 2022 / 23 / 24 / 25 |
|---|---|---|---|
| ADP + lineup need + price fixes (what the app does now) | **+29.1** | **+9 to +50** | +12 / +43 / +33 / +30 |
| + risk-tag price factors (age, injury history, new team, new coach) | +30.5 | -20 to +78 | +26 / +30 / +68 / -8 |
| + upside: value moved by boom-minus-bust odds | +15.5 | -25 to +59 | -22 / +23 / +32 / +35 |

Risk-tag prices: about the same on average but much less steady (2 seasons better, 2 worse, one of them below the plain ADP bot). Chasing boom odds: worse by 14 points a season.

## What we shipped

- **Boom / bust odds on every draft-board player** (draft board, mock and live draft, draft slot finder lineups, Claude's draft_plan board), from his draft spot at his position (kept players count). Only the short-season flag moves them. **Display only: they never change values or the board order.**
- **Risk tags** (age, missed time, new team, new head coach) as flags. Each tag's text gives its 2020-2025 record and says it doesn't change the odds. New team and new coach only appear once next season's rosters are in our data (preseason); before that the board shows age and missed time, counting this season's games so far.
- **Weekly boom / bust odds** in Claude's weekly_projections tool: read straight off the calibrated weekly range (docs/backtests/weekly-projections.md: 9.7% / 50.1% / 89.8% of games under the 10th / 50th / 90th percentile). The top-12-week score is found from this week's whole player pool. This restates the range as odds; it is not a new prediction, so it's a tie-breaker like floor vs ceiling.

## Caveats

- Sleeper ADP is a late-preseason snapshot, so the draft spot already knows some camp news.
- "Injury history" counts missed games for any reason (injury, suspension, benching).
- The replay ignores waivers and trades; real leagues recover some busts on waivers.
