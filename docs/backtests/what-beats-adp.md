# What beats ADP? Patterns in 44,936 real drafted teams

Run 2026-12-03. Code: `research/many-leagues/patterns.py` (team habits), `packages/projections/scripts/market_edges.py` (where ADP prices are wrong), `research/many-leagues/replay.py --attrs` (re-test as bot rules). Raw output: `research/many-leagues/results/patterns.txt`, `replay-price-adjustments.txt`.

## The question

The plain ADP bot (best available by Sleeper ADP, no hindsight) beat the real manager in the same seat 76% of the time. Do the drafts that beat ADP share habits we can copy?

## Method

- Every real team in 4,203 Sleeper leagues, 2022-2025 (44,936 teams), described only by what was known on draft day: positions by round, how far each pick was from ADP, rookies, players coming off a short season, QB stacks, handcuffs, kicker/defense timing, and more.
- Graded on what the roster really scored (best weekly lineup, weeks 1-14, no waivers or trades) relative to the other teams in its league.
- A pattern only counts if it points the same way in all 4 seasons (season-clustered confidence interval). Patterns that flip between seasons are luck.
- Separately, 939 player-seasons with ADP 1-180 (2020-2025): which kinds of players beat or miss their ADP price.
- Finally, the winning patterns were turned into bot rules and re-run in the 4,203-league replay, with any numbers fitted on other seasons only.

## Habits that held up in every season

Points per season vs league average for one standard deviation more of the habit:

| Habit | Effect | Seasons 2022 / 23 / 24 / 25 |
|---|---|---|
| Picks of players outside the top 250 ADP | -27 | -15 / -26 / -47 / -19 |
| Reaches of 15+ picks (rounds 1-10) | -19 | -16 / -12 / -29 / -20 |
| Late-round value (picking later than ADP, rounds 9+) | +18 | +25 / +8 / +23 / +19 |
| Early value (rounds 1-3) | +15 | +21 / +11 / +13 / +16 |
| Rookies in rounds 9+ | -13 | -14 / -4 / -18 / -15 |
| Rookies in rounds 1-8 | -9 | -8 / -11 / -7 / -12 |
| No TE / no QB / no K / no DEF drafted | -5 to -10 | negative every season |
| Handcuffs (two RBs from one NFL team) | -3 | negative every season |

## Habits that did NOT hold up (flip between seasons)

RB-heavy vs WR-heavy starts, early QB, early TE, QB stacks, young vs old players, draft slot. For example, two RBs in rounds 1-2: -20 in 2022, +37 in 2025. These are what most draft advice argues about, and in this data they're mostly the luck of that season.

## How much of a draft's result is habits vs luck

Draft habits explain 13-19% of the spread in results within a season, but only 0-7% when the habits learned from three seasons are used to predict the fourth. Top-quartile and bottom-quartile teams look almost the same on paper: top teams reached a little less and took slightly fewer rookies and injury-returners. Most of the difference is which players hit.

## Where ADP's prices are wrong (player level, 2020-2025)

| Player group | Points vs ADP price | Seasons negative |
|---|---|---|
| **Veterans coming off a season of under 10 games** | **-21** (priced ~18% too high) | **6 of 6** |
| Rookies drafted in rounds 8+ | -8 | 5 of 6 |
| Players our projection likes more than ADP does (top 2 of 5 groups) | +5 to +15 | mostly positive |
| Players our projection likes much less than ADP does | -11 | 5 of 6 |
| Team change, coach change, age group, position x round | mixed | no |

## Re-tested as bot rules (4,203-league replay, vs plain ADP bot)

| Draft value | vs ADP bot | Season 95% CI | 2022 / 23 / 24 / 25 |
|---|---|---|---|
| ADP + lineup need (current) | +27.5 | +4 to +53 | +8 / +30 / +32 / +44 |
| + price corrections (injury-returners x0.82, late rookies x0.95; fitted on other seasons) | **+29.1** | **+9 to +50** | +12 / +43 / +33 / +29 |
| + our projections reshuffling ADP order 25% | +31.6 | -12 to +73 | +26 / +23 / +68 / +5 |
| both | +31.4 | -20 to +80 | +25 / +31 / +70 / -7 |

## What it means

1. **The "better than ADP" approach is ADP plus discipline.** Every habit that held up is about not giving away value: don't reach, take players who fall, fill every lineup spot, skip unranked fliers and handcuffs. The ADP bot already does these, which is why it beats 76% of people.
2. **One real market mistake:** players coming off a short season are priced about 18% too high, every season. Rookies, especially late ones, are slightly overpriced too. Correcting for both adds about +2 points a season and makes results steadier (narrower range). It's real but small because only a few such players matter in each draft.
3. **Roster-shape strategies don't transfer across seasons in general.** The exception is league-specific: against JandO-style opponents who reach for RBs, taking RBs in rounds 1-2 was worth about +54 (simulated leagues, earlier report). Edges come from how your league's managers draft, not from a universal template.
4. **This test ignores waivers and trades.** Late-round fliers and rookies get some value back in real leagues through mid-season breakouts, so the late-rookie penalty is an upper bound.
