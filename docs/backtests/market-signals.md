# Can last-season stats beat the ADP price? (free data, 2020-2025)

Run 2026-12-04. Research only: no app or prediction code changed. Code: `research/market-signals/signals.py`; raw output: `research/market-signals/results/`.

## Question

The dossier values players at their ADP price plus lineup need. Analysts often adjust ADP with last-season signals (touchdown regression, QB rushing, RB receiving, per-route efficiency, target share, team environment built from teammates' ADP, second-year players, last year's ADP, rookie draft capital). Do those adjustments make better rankings or better drafts with free nflverse data?

## Method

- 939 player-seasons with Sleeper half-PPR ADP 1-180, 2020-2025. Price = what players at that positional ADP rank scored in other seasons (the dossier's market curve).
- Graded two ways: season points (what a draft cares about) and points per game with 8+ games.
- "Per route" stats need route counts, which aren't free; the stand-in is per team pass attempt.
- Single signals: top third vs bottom third within position and draft range (early / middle / late); counts only if the gap points the same way in 5+ of 6 seasons.
- Combined: ridge model per position, and a rules model keeping only signals that held in the training seasons; both refit for each held-out season.
- Draft replay: 4,203 real Sleeper drafts (8,404 team-seasons, 2022-2025) via `replay.py --attrs` (new optional `f_sig` price factor in `common.py`).

## Results

Signals that held in 5-6 of 6 seasons (per game unless noted): early QB high TD rate -1.3; middle RB high TDs (6/6 in season points, about -36 pts); middle RB crowded backfield -1.9; WR target share and first downs per team attempt, early (+0.4/+0.2) and late (+1.4/+1.2); late WR on a crowded high-scoring offense -1.8; early WR deep aDOT -1.0 (6/6); TE last-season PPG +1.0 and yards per team attempt +0.7 (6/6); early TE on pass-heavy offense +2.5. QB rushing, RB receiving, second-year players and last year's ADP did not hold.

Combined, held out (rank correlation within position, all positions):

| Grade | Price alone | + all signals | + rules only |
|---|---|---|---|
| Season points | 0.464 | 0.457 | 0.440 |
| Points per game | 0.572 | 0.551 | 0.563 |

Draft replay, points per season vs plain ADP bot:

| Draft value | vs ADP bot | 2022 / 23 / 24 / 25 |
|---|---|---|
| ADP + lineup need (current) | **+27.5** | +8 / +30 / +32 / +44 |
| + signals, per-game ridge | +18.5 | -30 / +35 / +12 / +69 |
| + rookie price by NFL draft round | +19.7 | +11 / +5 / +22 / +45 |
| + signals, season-points ridge | +5.9 | -85 / -9 / +61 / +72 |
| + rules only (per game / season) | +5.8 / -12.2 | large swings |

## Conclusion

The consistent signals are real but small (0.5-2.5 points per game), and together they do not beat the ADP price out of sample. Keep the dossier as ADP + lineup need (+ the two price fixes from `what-beats-adp.md`). Use the consistent signals as plain-language flags or tie-breakers inside a tier, and as candidate features for our own projections v2; re-test with route data or after the 2027 draft-day snapshots.
