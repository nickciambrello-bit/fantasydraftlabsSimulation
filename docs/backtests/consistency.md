# Consistency rating: does week-to-week steadiness help?

Run 2026-12-05. Code: `research/consistency/` (rating, draft replay, weekly test). Raw output: `research/consistency/results/`.
App: unchanged (nothing shipped).

## The question

Give every player a consistency rating (how steady his weekly scores are), then use it in (1) weekly projections and
(2) the pre-draft board, or even favor it over the current formula (ADP price + lineup need). Does it help?

## The rating

Built only from games a player had already played (last season for the draft; his last 17 games for a week, 6+ needed).

- **Raw swing** = standard deviation / average of his weekly half-PPR points. This is what most sites show. Its problem:
  low scorers always look streaky, so it mostly measures how good a player is.
- **Consistency rating** = how steady he is *compared with players who score as much at his position*. This is the pure
  version, shown 0-100 within his position.

## Results

### 1. It is not a lasting trait

Correlation between last season and this season (players with 6+ games both years, 5+ points a game):

| | QB | RB | WR | TE | All |
|---|---|---|---|---|---|
| Points per game | 0.52 | 0.66 | 0.64 | 0.56 | 0.75 |
| Raw swing | 0.16 | 0.39 | 0.25 | 0.08 | 0.37 |
| **Consistency rating** | 0.12 | 0.13 | 0.08 | 0.00 | **0.08** |

Points per game repeats; steadiness at the same scoring level barely does (0.02 to 0.18 by season). The raw swing repeats
somewhat only because it is partly a measure of scoring level, which the board already has through ADP.

### 2. Steady players did not beat their draft price

800 drafted player-seasons 2020-2025 (half-PPR, ADP top 180). Points vs what players drafted at the same spot scored in
other seasons: steadiest third +2.0%, middle +7.3%, streakiest +5.2%. By raw swing, the steadiest third did *worse* than
the streakiest in 6 of 6 seasons (about -5%). Only QBs leaned the other way (5/6 seasons, about 15 QBs a season), and the
QB-only bot below still lost.

### 3. Draft replay (8,404 team-seasons from 4,202 real Sleeper drafts, 2022-2025)

Bot takes a seat, everyone else makes their real picks. Compared with the current board in the same seat. Season-clustered
95% ranges. All-play = share of other teams' weekly scores beaten, the measure consistency is supposed to improve.

| Board | Points vs current | 95% range | Seasons better | All-play win % |
|---|---|---|---|---|
| Plain ADP | -25.5 | -48.9 to -3.7 | 0/4 | 60.0% |
| **Current board (ADP price + lineup need)** | 0 | | | **62.0%** |
| Control: random nudges, same size as "light" | -25.8 | -95.6 to +38.8 | 1/4 | 59.9% |
| + consistency, light (up to +-20%) | -112.3 | -186.6 to -34.5 | 0/4 | 53.1% |
| + consistency, strong (up to +-40%) | -156.1 | -263.1 to -43.2 | 0/4 | 49.7% |
| Consistency first (order 50% ADP / 50% consistency) | -175.5 | -315.8 to -29.3 | 0/4 | 48.2% |
| + consistency, strength fitted on other seasons (~+-1%) | -6.8 | -56.6 to +45.1 | 2/4 | 61.4% |
| + raw swing, light | -66.5 | -86.5 to -46.2 | 0/4 | 56.7% |
| + consistency, light, QBs only | -31.2 | -71.7 to +7.4 | 1/4 | 59.5% |

Every version that leans on consistency loses points *and* weekly wins, and the light version loses more than random
nudges of the same size, so the rating points slightly the wrong way. "Consistency first" turns a 62% all-play team into
a below-average one. The fitted version shrinks itself to about +-1% and is noise.

### 4. Weekly projections (18,847 player-weeks 2021-2025, the app's Sleeper + ours blend)

| | Today | + consistency | Seasons better |
|---|---|---|---|
| Average projection, typical miss (RMSE) | 6.2567 | 6.2576 | 3/5 (worse overall) |
| Floor/median/ceiling loss (lower = better) | 4.4194 | 4.4300 (rating) / 4.4263 (raw swing) | 0/5 / 1/5 |

With today's ranges, the steadiest third fell under its floor 9.2% of the time and the streakiest 9.9% (target 10%),
and which group fell short more flipped by season. Steady-looking players do not stay inside a tighter range than
today's ranges already give them.

## Decision

Not added to projections, the draft board, start/sit or any recommendation. This matches earlier findings: boom/bust risk
tags did not hold (`boom-bust.md`) and floor-vs-ceiling is a tie-breaker only (`start-sit-strategy.md`). The idea left
open there (player-specific ranges) is now tested and does not help either. Week-to-week steadiness is mostly luck once
you know how much a player scores; ADP and the weekly projection already carry the part that repeats.
