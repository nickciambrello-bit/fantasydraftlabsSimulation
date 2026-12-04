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

## Follow-up (2026-12-04): what the app now does

**Price fixes at half strength.** The two proven price fixes (veterans coming off a short season, rookies after pick 84) were re-tested at full and half strength, because the draft rehearsal had found the full-strength version noisy within one draft.

| Test | Current | Full strength (x0.82 / x0.95) | Half strength (x0.91 / x0.975) |
|---|---|---|---|
| 4,203-league replay, pts/season vs ADP bot | +27.5 (CI +4 to +53) | +29.1 (CI +9 to +50) | **+33.0 (CI +16 to +50)**, ahead in 3 of 4 seasons |
| Draft rehearsal, best fit every pick, vs no fix | 0 | -1.2 (range -37 to +34) | +0.4 (range -28 to +29) |

Half strength is better in the big replay and neutral in the rehearsal, so the draft board (Draft day, mock draft, draft plan) now trims those players' projections by 9% and 2.5% (`DRAFT_BOARD_PRICE_FIX_STRENGTH`, `apps/web/lib/draftSetup.ts`). Rehearsal: `FIX_MISSED=0.91 FIX_ROOKIE=0.975 vite-node scripts/backtest-draft-plan.ts`; replay: `replay.py --attrs` with the halved factors.

**Flags and tiers (display only).** Every board player gets a tier within his position (a new tier starts at a real drop-off in projected points per game) and the signals above that held in 5-6 of 6 seasons as flags with a one-line reason (`packages/engine/src/draft/signals.ts`). They never change values or order. Shown on Draft day, in the mock draft, and in Claude's `draft_plan` tool. Last-season stats ship in `our-projections.json` (`last` block, `fdl_proj/last_season.py`).

**Our own projections v2 (tested, left off).** The same last-season stats were added as inputs to our season model (`SIGNAL_FEATS` in `fdl_proj/model.py`), each season projected only from earlier seasons:

| Version | Season mean miss | Season rank accuracy | QB | TE | Weekly mean miss (same 19,213 player-weeks) |
|---|---|---|---|---|---|
| v1 (current) | 54.7 | 0.392 | 0.228 | 0.308 | 4.851 |
| v2, signals for every position | 54.7 | 0.407 | 0.269 | 0.334 | not run |
| v2, signals for QB and TE only | **54.5** | **0.406** | **0.271** | **0.322** | 4.860 |

The season projection improves (QB better in 6 of 6 seasons), but the weekly model built on top of it gets slightly worse (worse in 3 of 5 seasons), and the app only uses the weekly numbers today. So it ships switched off (`FDL_SIGNAL_POS=QB,TE` turns it on); re-test when season numbers are used, after the 2027 draft-day snapshots.
