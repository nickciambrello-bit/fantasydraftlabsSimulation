# JandO trade market (2025 and 2026)

How the trade calculator's "going rate" for draft picks was set. Source: every
completed trade in the JandO Sleeper league in 2025 and 2026 (Sleeper API),
player points from nflverse weekly stats (half PPR).

- **Pick value**: next-season half-PPR points above a late-round replacement for
  a player drafted in that round, 2018-2025 (analog library), smoothed:
  `120 * exp(-0.17 * (round - 1 + keepers))`. Raw round averages: 116, 98, 76,
  64, 54, 51, 39, 34, 24, 35, 21, 13.
- **Player value**: points above replacement per game (QB13, RB30, WR36, TE13
  weekly levels) times the weeks left after the trade.

Deadline trades (weeks 10-12), from the side that gained this-season value:

| Season | Week | Buyer | Gained this season | Gave in pick value | Rate |
|---|---|---|---|---|---|
| 2026 | 10 | drewmeehan (Josh Allen for D.J. Moore, 2027 R2 for R7) | +24 | 59 | 2.5 |
| 2026 | 11 | ssinnott (Carnell Tate; 2027 R5 for R12) | +12 | 41 | 3.4 |
| 2026 | 12 | brolitz (Jahmyr Gibbs for Chuba Hubbard; 2027 R3 for R7) | +51 | 37 | 0.7 |
| 2026 | 12 | kevkolb1 (Davante Adams for Croskey-Merritt; 2027 R4 for R12) | +19 | 51 | 2.7 |
| 2025 | 10 | berkyterkster (Kyren Williams for Singletary; 2026 R2 for R12) | +69 | 85 | 1.2 |
| 2025 | 10 | ssinnott (Puka Nacua + 2 RBs for Jordan Mason; 2026 R2, R4 for R8, R11) | +147 | 107 | 0.7 |
| 2025 | 10 | jackpiell (Jalen Hurts for Sam Darnold; 2026 R5 for R11) | +40 | 33 | 0.8 |
| 2025 | 11 | berkyterkster (Mahomes for Caleb Williams; 2026 R5 for R8) | +12 | 20 | 1.7 |
| 2025 | 11 | teamfuckkevsbitch (Saquon + Waddle for Blue + Jeudy; 2026 R2, R6 for R10, R16) | +97 | 114 | 1.2 |
| 2025 | 12 | tbahr (Courtland Sutton; 2026 R6 for R14) | +15 | 51 | 3.4 |

Median 1.45, pooled 1.23 pick points per this-season point. The calculator uses
1.25. Pattern: nearly every deadline deal pairs players with a pick swap, and
the team buying this-season points pays by moving down in next year's draft.
Week 1 trades are mostly draft-position swaps and were left out. Values use the
players' full-season per-game rates, so they're a rough baseline, not what each
team expected at the time.
