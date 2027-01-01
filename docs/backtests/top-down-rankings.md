# Team-first ("top-down") weekly rankings test (Dec 2026)

Nick asked whether building our weekly rankings the way Pat Thorman does would help. Thorman (Establish the Run) has
finished in FantasyPros' weekly top 4 four years running. In
[his public Q&A](https://lr.in.psf.lt/r/fantasyfootball/comments/15mmjg1/i_write_and_rank_for_establish_the_run_ama) he says
he builds projections top-down: league trends, then team volume (pace, plays, pass rate), then each player's share,
adjusted for Vegas team totals.

Our weekly model (`RankingModel`, fdl_proj/weekly.py) already uses the Vegas total, the spread, and each player's last-3-game
target and carry shares. It did not have team volume. Code: `research/fp-accuracy/topdown.py`, `fresh_topdown.py`.

## What we added (all free nflverse play-by-play, known before kickoff)

- **Team:** plays per game, dropback rate, neutral-situation dropback rate, neutral seconds per play (pace), pass rate over
  expected, points per game. Season to date before the week, with 4 games of last season's number mixed in.
- **Opponent defense:** plays, dropback rate and points it allows per game, same way.
- **Expected volume this week:** team plays (own pace + what the defense allows + more plays when Vegas expects more
  points), dropback rate (+ game script from the spread), then the player's share: expected targets, carries, pass
  attempts.
- **Fantasy-point share:** his share of the team's fantasy points so far, times team fantasy points implied by Vegas.

Graded the FantasyPros way against consensus (ECR), same as [fantasypros-accuracy.md](fantasypros-accuracy.md). Lower is
better; "Sun" = game-day inactives known to both, the column that counts.

## Results, 2021-2025 (each season trained on earlier seasons only)

| Version | Fri | Sun |
|---|---|---|
| Current recipe (1 run) | -1.39% | +0.65% |
| + all team-first features | -1.52% | +0.59% |
| + expected volume only | -1.53% | +0.45% |
| + fantasy-point share only | -1.50% | +0.59% |
| + team/defense numbers only | -1.39% | +0.63% |
| Blend 10% / 20% / 30% straight top-down projection | | +0.64% / +0.71% / +1.00% |

Noise check: the same model with different random seeds moves between +0.49% and +0.65%. Averaged over 5 seeds,
current = +0.52% and + volume = +0.47%. Every gain above is inside that range.

## Fresh test, 2026 weeks 1-12 (trained on 2018-2025)

| Version | Fri | Sun |
|---|---|---|
| Current recipe | -1.09% | +1.15% |
| Current, 5-seed average | -0.86% | +1.38% |
| + expected volume | -0.89% | +1.32% |
| + all team-first features | -1.73% | +0.70% |

## Re-check through 2026 week 16 and switch (Jan 2027)

Same test with 4 more weeks, every version averaged over 5 seeds so seed noise is out of the comparison:

| Version (5-seed average) | 2021-25 Fri | 2021-25 Sun | 2026 wk 1-16 Fri | 2026 wk 1-16 Sun |
|---|---|---|---|---|
| Current recipe | -1.50% | +0.52% | -0.53% | +1.17% |
| + expected volume only | -1.53% | +0.47% | -0.51% | +1.17% |
| **+ all team-first features** | **-1.54%** | **+0.47%** | **-0.99%** | **+0.66%** |

Fixed before this run: the fantasy-point share was only filled in for weeks the player went on to play (it came from that
week's own stat row), which a live projection can never know. It is now his share through his last game before the
week, carried forward through weeks he sat. The inactives-known column did not move; the Friday column gave up a little.

**Shipped (Nick chose "switch it", Jan 1 2027):** the public weekly rankings (`RankingModel`) now use all team-first
features, averaged over 5 seeds. Code moved to `packages/projections/fdl_proj/teamctx.py`; the daily build adds them
from play-by-play. The app's weekly blend (Sleeper + ESPN + ours) is unchanged. Tie over 2021-25 (ahead 3 of 5
seasons), about half a point better than consensus-gap this season.

## Verdict (Dec 2026, before the re-check)


**No change shipped.** Team volume is already mostly priced in by the Vegas total, the spread and the player's recent
shares, which the model had. Expected volume and the straight top-down blend did not help; averaging model runs did not
either. "All team-first features" was a tie on 2021-25 and better on 2026 so far; one good stretch is not enough, so it
gets re-checked after week 17 (`fresh_topdown.py`) before anything changes.

Note: current-recipe numbers differ a little from fantasypros-accuracy.md because the consensus archive and stats were
re-downloaded (more 2026 weeks, later stat corrections). Comparisons inside this page all use the same data.
