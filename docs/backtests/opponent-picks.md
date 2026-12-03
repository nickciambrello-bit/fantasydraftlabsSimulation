# Opponent-pick backtest (Dec 2026)

How well the draft model predicts what JandO's managers actually pick. It drives the mock draft, the draft plan, Draft day's "still there at your next pick" and the pick recommendation, so it matters for all of them.

**Method.** `apps/web/scripts/backtest-opponent-picks.ts`, run in GitHub Actions (workflow "Opponent-pick backtest", it needs Sleeper). For each of the 894 non-keeper picks in JandO's 2022-2026 drafts, the board is rebuilt just before the pick and the model gives every player a chance of being taken. The market order is Sleeper's weeks 1-3 projections for that season in JandO scoring (the app's own value order). Each manager's habits and the league's positional curve come only from the *other* seasons, so nothing is learned from the draft being scored. On top of that, every setting is checked season by season with the settings chosen on the other seasons only.

**What changed** (engine `PICK_MODEL` and `LEAGUE_CURVE_BLEND`, `packages/engine/src/draft/mockDraftEngine.ts`):
- Managers consider far more of the board (top 160, was 40) and interest falls off more slowly down the board (decay 45, was 8). The old model was too sure the top of our value list would go: 32% of real picks were players it gave no chance at all.
- Each manager's position habits count half as strongly, with more smoothing (x0.5, 3 pseudo-picks per position; was x1 raw counts).
- New: the league's own positional draft curve. The default board (no uploaded rankings) is bent 75% toward where this league usually takes the 1st, 2nd, 3rd... player at each position, so a QB our projections love goes where JandO actually drafts QBs. With uploaded rankings, the uploaded order is used as is.

| Model | Log loss (lower better) | Top-1 | Top-5 | Actual pick in the considered pool |
| --- | --- | --- | --- | --- |
| Before (decay 8, top 40, habits x1, s1, raw, curve 0) | 6.815 | 3.8% | 22.4% | 68% |
| Value order, no habits (decay 70, top 160, habits x0, curve 0) | 4.892 | 3.7% | 20.6% | 89.6% |
| Best on value order (decay 70, top 160, habits x1, s3, raw, curve 0) | 4.808 | 4.9% | 24% | 89.6% |
| Best (decay 45, top 160, habits x0.5, s3, raw, curve 0.75) | 4.629 | 4.1% | 20.9% | 92.7% |

Each season scored with settings tuned on the other seasons only:

| Season | Before log loss | After log loss | Settings used |
| --- | --- | --- | --- |
| 2026 | 6.743 | 4.68 | decay 45, top 160, habits x0.5, s3, raw, curve 0.75 |
| 2025 | 6.873 | 4.764 | decay 45, top 120, habits x0.5, s3, raw, curve 0.75 |
| 2024 | 7.145 | 4.564 | decay 45, top 160, habits x0.5, s3, raw, curve 0.75 |
| 2023 | 6.902 | 4.585 | decay 45, top 160, habits x0.5, s3, raw, curve 0.75 |
| 2022 | 6.403 | 4.57 | decay 45, top 160, habits x0.5, s3, raw, curve 0.75 |

"Still there at your next pick" (top 30 players after each pick, 25020 calls):

| Model | Brier (lower better) |
| --- | --- |
| Before | 0.196 |
| After | 0.1591 |


Calibration after (predicted chance he's still there vs how often he was):

| Predicted | Actual | Calls |
| --- | --- | --- |
| 4% | 55% | 180 |
| 16% | 60% | 164 |
| 26% | 55% | 234 |
| 35% | 58% | 429 |
| 45% | 55% | 825 |
| 55% | 57% | 1553 |
| 65% | 59% | 2830 |
| 75% | 67% | 4385 |
| 85% | 80% | 5432 |
| 97% | 94% | 8988 |

Calibration before:

| Predicted | Actual | Calls |
| --- | --- | --- |
| 1% | 57% | 4813 |
| 15% | 54% | 728 |
| 25% | 61% | 566 |
| 35% | 68% | 634 |
| 44% | 63% | 668 |
| 54% | 65% | 767 |
| 65% | 73% | 868 |
| 75% | 75% | 1157 |
| 85% | 84% | 1744 |
| 99% | 96% | 13075 |

**Still weak.** Picking the exact player is still hard (about 4% top-1, 21% top-5). The rare "he'll surely be gone" calls are still too confident: those players were still there about 55% of the time. The cause is the market order. Projections are not the league's real draft board (no historical ADP is available for free). Uploaded rankings or real ADP would help most. Re-run the workflow after each draft to keep this current.
