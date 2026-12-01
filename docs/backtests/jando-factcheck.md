# JandO fact-check: 2025 and 2026 (through week 12)

How the app's in-season tools would have done in Nick's league, replaying each
week with the information available at the time and comparing with what
actually happened. Script: `apps/web/scripts/factcheck-jando.ts`, run by the
"JandO fact-check" GitHub workflow (Sleeper isn't reachable from the dev
sandbox). Run of 2026-12-01.

**Caveat.** Sleeper serves past weeks' projections as last updated, with
today's injury status, so the replay can't zero out players ruled out that
week. The prediction ledger (saved before kickoff, going forward) is the clean
test; this replay is the rougher look back.

## Results

| Tool | 2025 | 2026 (wk 1-12) | Verdict |
|---|---|---|---|
| Matchup win chance: favorite won | 64% (168 calls) | 61% (144) | Well calibrated (table below). No change. |
| Matchup Brier score (0.25 = coin flip) | 0.22 | 0.24 | Fitted shrink factor k = 1.07 ≈ 1: no correction needed. |
| Starter projections: average miss | 5.5 pts | 5.7 pts | WRs ~5% too high both seasons; kickers a bit low. Corrected. |
| Start/sit: our lineup vs the one started, when they differed | ours better 50, worse 39; +2.3 pts/wk | ours better 51, worse 37; +1.1 pts/wk | Helps. |
| Playoff odds Brier (weeks 4-14) | 0.06 | not graded yet | Good. |
| FAAB "50% / 75% / 90%" bids beat the winning bid | 37% / 66% / 89% (all 227 claims) | | Bids too low. Corrected. |

Matchup calibration (both seasons):

| We said | Calls | Happened |
|---|---|---|
| 10-20% | 6 | 0% |
| 20-30% | 18 | 28% |
| 30-40% | 43 | 33% |
| 40-50% | 89 | 44% |
| 50-60% | 89 | 56% |
| 60-70% | 43 | 67% |
| 70-80% | 18 | 72% |
| 80-90% | 6 | 100% |

## Corrections built in (fit on 2025, checked on 2026)

**FAAB bids** (`FAAB_QUANTILES`, engine `waivers.ts`). Winning bids rise
through a season, so bids read a higher quantile of past winners: 50% → 0.62,
75% → 0.83, 90% → 0.92.

| Bid | 2026 win rate before | 2026 win rate after (2025 fit) |
|---|---|---|
| "50%" | 38% | 53% |
| "75%" | 67% | 77% |
| "90%" | 88% | 89% |

**Projections** (`PROJECTION_SCALE`, engine `accuracy.ts`, applied in
`projectedPoints`): WR × 0.955, K × 1.046 (damped fit on both seasons).

| 2026 starters | Before | After (2025 fit) |
|---|---|---|
| WR projected vs scored | 11.02 vs 10.57 | 10.49 vs 10.57 |
| All positions, average miss | 5.69 | 5.66 |

**Playoff seeding**: JandO's 8th seed goes to the most points among the teams
that missed on record. The sim now models that (`pointsSeeds`). 2025 can't tell
the two rules apart (the 8th seed was the same team either way); Brier 0.06
record-only vs 0.07 with the rule, within noise.

**Not changed**: matchup win chances (already calibrated) and the start/sit
method.
