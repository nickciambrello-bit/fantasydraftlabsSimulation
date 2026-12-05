# Our own rankings, graded the FantasyPros way (Dec 2026)

Nick wants Fantasy Draft Labs to enter FantasyPros' accuracy contest with **our own** rankings: no Sleeper, ESPN or
FantasyPros numbers in them, only free public stats. This page says how they grade, how our rankings would have scored,
what we improved, and what we built. Code: `research/fp-accuracy/`.

## How FantasyPros grades

Sources: [in-season method](https://support.fantasypros.com/hc/en-us/articles/44470556043547),
[draft method](https://support.fantasypros.com/hc/en-us/articles/115002307688),
[weekly competition page](https://www.fantasypros.com/weekly-rankings-competition/),
[how experts join](https://support.fantasypros.com/hc/en-us/articles/115001268328-How-do-fantasy-experts-benefit-by-sharing-their-rankings-with-you).

- **Weekly (in-season):** half-PPR, QB/RB/WR/TE count toward Overall (K, DST, IDP separate). Positional ranks. Graded on the
  ranks published at kickoff (Thursday players lock at Thursday kickoff, the rest at 1 PM ET Sunday). Player pool = top
  N by consensus + top N by actual points (QB 20, RB 40, WR 50, TE 15). Each rank slot is worth the historical average
  points of that slot; the "accuracy gap" is |slot points - actual points|; lower is better. Weekly scores become
  z-scores against the field, weeks 1-17, worst week per position dropped from week 8. Over 150 experts in 2024-25.
- **Minimum list:** 20 QB, 50 RB, 60 WR, 15 TE. Publish by 5 PM ET Wednesday, update as often as you like.
- **Draft:** snapshot just before week 1, half-PPR, pools QB 25 / RB 50 / WR 60 / TE 20, slot points from a 3-season
  average, gaps weighted down to 0.5 for players consensus ranked deep.
- **Joining:** no public form. Experts email experts@fantasypros.com; rankings go in through their free Online Player Ranker
  or a tab-delimited feed they explain by email. No prizes; winners get badges, and rankings *may* be used in consensus.
  Model entries are allowed in practice: Razzball's projection model finished top 5 in 2017
  ([Razzball](https://football.razzball.com/rudy-nflfantasypros-2017)).

What we can't copy: the z-scores and the out-of-pool penalty need every other expert's ranks. So below we grade raw gaps
and count how often we beat **consensus (ECR)** graded as if it were one expert. Consensus history comes from
DynastyProcess' public archive of FantasyPros pages (a Friday snapshot each week, PPR pages), used only as the yardstick.

## Weekly results (2021-2025, 316 position-weeks; each season predicted from earlier seasons only)

Gap vs consensus, lower is better (+1% = 1% more total miss than consensus).

| Rankings | Friday info for both | Game-day inactives known to both |
|---|---|---|
| Sleeper's projections (yardstick, not ours) | -4.8% (thanks to late news) | -0.7% |
| Ours, model live today (v2) | +0.4% | +0.9% |
| **Ours, new recipe** | **-1.2%**\* (beat consensus 57% of weeks) | **+0.3%** (49% of weeks) |

\* 2021-25 Friday figure is the v3 model x chance he plays before the last smoothing step; the smoothing was tuned on the game-day column.

**Fresh test, 2026 weeks 1-12** (recipe picked before this was run):

| Rankings | Friday info for both | Inactives known to both |
|---|---|---|
| Ours, v2 | -0.2% | +1.3% |
| **Ours, new recipe** | **-1.1%** (beat consensus 60% of weeks) | **+0.04%** (52% of weeks) |

Plain English: with the same information, our own rankings now **tie the FantasyPros consensus**. They beat it when the
consensus snapshot is older than ours (Friday), and that edge goes away once everyone knows who is inactive. Sleeper's big
lead over Friday consensus is almost all game-day news, not better modeling. A 90% bootstrap range on 2021-25 is about
-0.4% to +0.7%, so "tie" is the honest word. We can't say where a tie with consensus lands among 150+ experts.

What changed (all free nflverse data):
1. **Rank by expected points, not "points if he plays":** a learned chance-he-plays (injury report, practice, games
   missed, snap share) times points. Biggest gain when graded on Friday info.
2. **Walk-ons:** players with no preseason projection (signed late, called up) now get ranked once they have played. They
   were ~2.5% of each week's graded pool and we used to leave them off.
3. **v3 features:** air-yards share, weighted opportunity, last game, season snap share.
4. **Smoother model** (bigger leaves) and **20% season-to-date average** mixed in.
Tried and dropped: red-zone/goal-line shares from play-by-play and a starting-QB-out flag (no gain beyond noise),
position-specific models (worse), heavier season-to-date mixes (worse).

The app's weekly numbers (the Sleeper + ESPN + ours blend) are **unchanged**; the new recipe only feeds the public rankings.
Switching the blend's "ours" part to it is a separate before/after.

## Draft results (2021-2025 preseason, positional ranks)

| Rankings | Gap vs consensus |
|---|---|
| ADP order (market, not ours) | +0.5% |
| Ours (season model) | **+5.5%** (beat consensus 30% of position-seasons) |

Our own draft rankings are clearly worse than consensus, the same finding as earlier work (our model alone doesn't beat
ADP). **Don't enter the draft contest yet**; revisit before the 2027 draft.

## What we built

- `packages/projections`: `RankingModel` + `ranking_lists` (fdl_proj/weekly.py); the daily "Projections" build writes
  `week.rankings` (QB 40, RB 80, WR 110, TE 45 deep) into our-projections.json. Extra run Sunday 10:30 AM ET in season.
- Public page **/expert-rankings** (no sign-in): weekly and draft lists by position, with a "made from public stats
  only" note. Feed: `/api/expert-rankings?view=weekly&pos=RB&format=tsv` (also `csv`, `json`), one player per line.

## Licensing and fairness

- The app's blend includes Sleeper (Rotowire) and ESPN projections. Submitting that as "our" expert entry would pass off
  others' work as ours and would break Sleeper's non-commercial API terms. **The entry must be ours only**, which is what
  the page and feed publish.
- nflverse data is free and open; the NFL owns the underlying data. Fine for a free public page; check before charging.
- The FantasyPros consensus archive was only used to grade, never as an input.

## Next lever

Game-day inactives are worth about 4-5% of the score, far more than any model change. Our Sunday run has Saturday's news
but not the 11:30 AM ET inactive lists, and nflverse doesn't publish them live. A free inactive-list source would be
the next step.
