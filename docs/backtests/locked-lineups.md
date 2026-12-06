# Lineup advice after some games have been played (Dec 6, 2026)

Nick noticed the Lineup tab didn't know Josh Downs had already played Thursday and
was locked in his lineup. Fix: once a player's game kicks off (Sleeper's schedule
status `in_progress` or `complete`), he is locked where Sleeper has him. The advice
keeps a locked starter in his slot, never starts a locked bench player, and counts
real points: a finished game counts exactly what he scored, a game in progress
never less than his points so far. Applies to the Lineup tab, the home page tile
and the Claude `start_sit` tool. The prediction ledger no longer logs a win chance
once a game in the matchup has started (it would be graded on partly known results),
and no longer logs points calls for locked players.

Script: `apps/web/scripts/backtest-locked-lineups.ts`. Replays JandO's finished
regular-season weeks (2025 + 2026, 312 team-weeks) as of Sunday morning, when every
Thursday/Friday/Saturday game is over.

| | Before fix | After fix |
|---|---|---|
| Advice before any game kicks off identical | | 312 / 312 |
| Team-weeks with a player from an early game | 209 | 209 |
| Advice Sleeper would refuse (bench a player who played, or start one from the bench) | 42 | 0 |
| Sunday-morning win chance, Brier score (lower = better) | 0.2257 | 0.2108 |
| Actual points of advised lineup, weeks where the old advice was allowed (167) | 119.71 | 119.76 |

Reading: pre-game advice is unchanged, so the pre-game accuracy numbers
(ledger, beat-the-sites benchmark) are unaffected. After Thursday, the old advice
was impossible to follow in 1 of 5 affected team-weeks, and the win chance is
more accurate because it counts the points already scored.
