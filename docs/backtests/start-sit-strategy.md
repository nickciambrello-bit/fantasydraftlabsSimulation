# Late-season strategy: floor vs ceiling, playoff waivers, blocking (Dec 4, 2026)

## Question

Does starting for **win probability** (ceiling when you're the underdog, floor
when you're favored) win more games than starting the **highest projections**?

## Data

300 finished Sleeper leagues per season (2024 and 2025; 8-14 teams, 1 QB, not
best ball), found by walking out from JandO's managers (`research/start-sit/crawl.py`).
Every regular-season team-week: the roster that week, Sleeper's weekly projection
for each player (in the league's scoring), the opponent's real starters, and what
everyone actually scored. **88,214 team-weeks.**

Script: `apps/web/scripts/backtest-start-sit.ts`. Raw output:
`research/start-sit/result-2026-12-04.json`.

## Result

| | 2024 | 2025 | Both |
|---|---|---|---|
| Team-weeks | 45,588 | 42,626 | 88,214 |
| Weeks the win-odds lineup differs | 419 (0.9%) | 364 (0.9%) | 783 |
| Wins, highest-projection lineup (those weeks) | 213 | 168 | 381 |
| Wins, win-odds lineup (those weeks) | 204 | 170 | 374 |
| Extra wins per 100 differing weeks | -2.2 ± 1.6 | +0.6 ± 1.5 | **-0.9 ± 1.1** |
| What the sim promised | +1.5 | +1.5 | +1.5 |
| Points per differing week | -0.1 | -0.1 | -0.1 |

By situation (both seasons): underdog 0.0 ± 2.1, close -1.0 ± 1.9, favored -1.3 ± 1.8.

**Reading it:** the win-odds lineup almost never differs from the
highest-projected one (under 1 week in 100), and when it does it wins about as
often, not more. The promised +1.5 is inside the noise, so the test can't rule
out a tiny gain, but at most it is worth a few hundredths of a win per season.
Floor vs ceiling is a **tie-breaker**, not a reason to bench a clearly better
projection.

**Why so small:** our ranges come from position and projection size (a
20-point QB vs a 6-point WR), not from each player's own boom/bust history, so
two players with similar projections rarely have very different ranges.

## What shipped

- **Start/sit (no change to which lineup is picked):** the answer now says
  whether you're the underdog, favored or close, and labels each change "more
  upside", "safer floor", "better on both" or "lower on both". The wording
  tells people to use floor/ceiling only for near-ties, per this result.
- **Playoff plan** (new app tab under Season and Claude tool `playoff_plan`):
  pickups ranked by lineup points added in the playoff weeks only (Sleeper's
  future-week projections, which already price in the opponent), DEF and K by
  playoff week vs yours, backup RBs behind the RBs you start (Sleeper depth
  chart), and blocking pickups.
- **Blocking:** each free agent's points added to each other team's lineup,
  times the chance you actually play that team in that round. The meeting odds
  come from the same season sim as playoff odds (new `focusTeam` bookkeeping;
  a test checks every other number is unchanged). On JandO in week 13 the best
  blocks were worth about 1 expected point, so blocking is rarely worth a roster
  spot; it shows up when an opponent has a real hole.

## Not backtested

- Playoff-schedule pickups and DEF streaming rest on Sleeper's projections for
  weeks 2-4 ahead. Sleeper only serves past weeks' projections as last updated
  (just before kickoff), so how good its early future-week numbers are can't be
  checked from here.
- Handcuff and blocking advice is bookkeeping on the same projections and
  sim, checked with unit tests, not graded on outcomes.
