# JandO trade market (2025 and 2026)

How the trade calculator's "going rate" for draft picks was set. Source: every
completed trade in the JandO Sleeper league in 2025 and 2026 (Sleeper API),
player points from nflverse weekly stats (half PPR).

- **Pick value** (`PICK_VALUE_BY_ROUND` in the engine): next-season half-PPR
  points above a replacement-level starter *at his position* (12-team 1QB:
  QB13, RB30, WR36, TE13 season totals) for players drafted in that round,
  2018-2025, busts counted as 0. Raw by round: 96, 72, 52, 42, 32, 29, 19, 25,
  15, 20, 15, 12, 8, 8, 8, 1; smoothed to 96, 72, 52, 42, 33, 28, 24, 21, 18,
  16, 14, 12, 9, 8, 7, 5. (A first version measured everyone against one
  flat baseline, which overrated QBs; fixed 2026-11-30.)
- **Player value**: points above replacement per game (QB13, RB30, WR36, TE13
  weekly levels) times the weeks left after the trade.

Deadline trades (weeks 10-12), from the side that gained this-season value:

| Season | Week | Buyer | Gained this season | Gave in pick value | Rate |
|---|---|---|---|---|---|
| 2026 | 10 | drewmeehan (Josh Allen for D.J. Moore, 2027 R2 for R7) | +24 | 48 | 2.0 |
| 2026 | 11 | ssinnott (Carnell Tate; 2027 R5 for R12) | +12 | 21 | 1.75 |
| 2026 | 12 | brolitz (Jahmyr Gibbs for Chuba Hubbard; 2027 R3 for R7) | +51 | 28 | 0.55 |
| 2026 | 12 | kevkolb1 (Davante Adams for Croskey-Merritt; 2027 R4 for R12) | +19 | 30 | 1.6 |
| 2025 | 10 | berkyterkster (Kyren Williams for Singletary; 2026 R2 for R12) | +69 | 60 | 0.87 |
| 2025 | 10 | ssinnott (Puka Nacua + 2 RBs for Jordan Mason; 2026 R2, R4 for R8, R11) | +147 | 79 | 0.54 |
| 2025 | 10 | jackpiell (Jalen Hurts for Sam Darnold; 2026 R5 for R11) | +40 | 19 | 0.48 |
| 2025 | 11 | berkyterkster (Mahomes for Caleb Williams; 2026 R5 for R8) | +12 | 12 | 1.0 |
| 2025 | 11 | teamfuckkevsbitch (Saquon + Waddle for Blue + Jeudy; 2026 R2, R6 for R10, R16) | +97 | 79 | 0.81 |
| 2025 | 12 | tbahr (Courtland Sutton; 2026 R6 for R14) | +15 | 20 | 1.33 |

Median 0.94, pooled 0.81 pick points per this-season point. The calculator uses
0.85. Pattern: nearly every deadline deal pairs players with a pick swap, and
the team buying this-season points pays by moving down in next year's draft.
Week 1 trades are mostly draft-position swaps and were left out. Values use the
players' full-season per-game rates, so they're a rough baseline, not what each
team expected at the time.

## Fair price (Dec 4 2026 update)

The calculator used to call a trade fair when the two teams' own "worth"
matched. A team out of the title race counts this season at a quarter, so for
a seller the "fair" price landed halfway between the buyer's gain and a
quarter of the seller's loss: about 0.32 pick points per point the buyer
gained, versus the 0.85 the league actually pays. That's why a star like
Ja'Marr Chase came back as worth a 7th to 11th-round pick.

Now a player's price is what the contender who gains the most from him would
pay (rest-of-season starter points plus keeper value at the going rate), and
never less than what he adds to his own team. Counter-offers bring a trade to
that price and can suggest pick swaps (your 2nd for their 11th), which is how
most JandO deadline deals were done.

Against the ten deadline trades above (pick value paid vs predicted from the
buyer's gain):

| Rule | Median error | Mean error | Predicted / paid (median) | Total predicted vs paid |
|---|---|---|---|---|
| Old (split the difference) | 20.6 | 24.1 | 0.34 | 155 vs 396 |
| New (contender's price) | 12.3 | 14.2 | 0.91 | 413 vs 396 |

Ja'Marr Chase at week 13 (5 weeks left): old about a 7th to 11th; new about a
3rd outright or a 2nd-for-11th/12th swap.
