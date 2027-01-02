# Weekly Matchup Report

An automatic weekly matchup report: a shared part calculated once for every league (layer 1), then a personal
"My Team This Week" part per league and team (layer 2). Built in 7 steps, with a stop after each one for Nick to test.

| Step | What | Status |
|---|---|---|
| 1 | Data check and plan | Done (Jan 2 2027), plan approved |
| 2 | Shared tables and calculations, filled in for 2026 | This PR |
| 3 | Report page with plain template sentences | Next |
| 4 | My Team This Week | |
| 5 | Automatic schedule and failure logging | |
| 6 | `weekly_report` Claude tool | |
| 7 | AI-written sentences (only if the template version is accurate) | |

## Data sources (tested live on Jan 1-2 2027, week 17)

| Source | Used for | Update seen after the Thursday game (ended ~11:30 PM ET) |
|---|---|---|
| nflverse weekly player stats | Every stat component, target share | ~10 hours |
| nflverse play-by-play | Red-zone targets and carries (inside 20 and 10) | ~5.5 hours |
| nflverse snap counts (Pro Football Reference) | Snap share (stands in for route rate, labelled "snap share") | ~7.5 hours |
| ffverse ffopportunity | Expected points, by stat so any scoring can be applied | ~9.5 hours |
| PFR advanced rushing (nflverse) | Yards before / after contact | ~2 days (Wednesday) |
| nflverse schedule (nfldata games.csv) | Kickoff (ET), spread, total | every 10-20 minutes |
| Sleeper weekly stats | Cross-check (and the same-day fallback in step 5) | near live |

Not available free in-season: route rate (no 2026 participation data) and slot/perimeter splits, so the report
uses snap share and leaves the slot/perimeter section out.

## Layer 1: what is calculated

`packages/projections/fdl_proj/report.py` (inputs: `report_data.py`). Report week W uses only games before W.

- **Defense vs position** (`weekly_defense_ranks`): for QB, QB passing, QB rushing, RB, RB rushing, RB receiving,
  WR, TE. Each defense's points allowed in each game minus that offense's normal output (its own average, mixed
  with 4 games of league average), averaged. Early in the season it is blended with last season (3 games' worth,
  half of last season's edge carried over) and marked "small sample" under 4 games. Rank 1-32, 1 = best matchup.
  Full season and last 5. Standard, half and PPR, plus the adjusted stat components so a custom league is
  re-scored exactly.
- **Player usage** (`weekly_player_usage`): last game, last 3, season: snap share, target share, rush share,
  red-zone targets/carries (inside 20 and 10), share of team red-zone chances, air yards, yards before/after
  contact, actual and expected points (all three scorings plus raw components), TD points over expected. Role
  trend (last 3 vs 4+ earlier games), usage with vs without each key teammate (with game counts), and results in
  good (rank 1-10) vs bad (23-32) matchups with game counts.
- **Game environment** (`weekly_game_environment`): kickoff (ET), total, spread, implied points per team, season
  and last-3 scoring, implied vs recent scoring.
- **Report notes** (`weekly_report_notes`): plain template sentences for top-3 totals and the 5 best / 5 worst
  matchups at QB, WR, TE, RB, with 1-3 player notes each. Every note stores the exact facts behind it and the
  Sleeper ids / teams it mentions.

Rules built in: players are linked by Sleeper id (gsis id -> Sleeper id map, plus the hand-checked list in
`packages/projections/data/sleeper-id-fixes.json`; unlinked players are listed in the run log, never matched by
name). Points are always re-scored from raw stats (Sleeper takes 1 point per interception, nflverse 2). Every
change is saved as a new version; nothing is overwritten. Signed-in users can read, only the server can write.

## Tests and checks

- Backtest: [docs/backtests/weekly-report-matchups.md](../backtests/weekly-report-matchups.md). Best-5 matchups
  beat expectation and worst-5 fell short at all four positions, 2022-2026.
- Hand-check: [handcheck-2026-week16.md](handcheck-2026-week16.md). 49 of 51 numbers match the source; the 2
  differences are explained.
- Unit tests: `packages/projections/tests/test_weekly_report.py` (scoring, no future leak, offense adjustment,
  custom scoring, safe to run twice, every number in a note is in its facts). Run in CI.
- End-to-end save tested on a local copy of the database with PostgREST: first run wrote 4,238 rows for weeks
  15-17, the second run wrote 0; signed-in users can read but not write; signed-out users can't read.

## Running it

```bash
pip install -r packages/projections/requirements.txt
python packages/projections/scripts/weekly_report.py --season 2026 --weeks 1-18 --out /tmp/wr       # JSON only
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
  python packages/projections/scripts/weekly_report.py --season 2026 --weeks 1-18 --upload         # save
```

On GitHub: Actions tab -> "Weekly report" -> Run workflow (manual only until step 5). A full season takes about
1 minute and is about 23,500 rows (13,824 defense ranks, 9,138 player usage, 272 games, 270 notes).
