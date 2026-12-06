# FantasyPros-style accuracy grading (research only)

Results and what they mean: [docs/backtests/fantasypros-accuracy.md](../../docs/backtests/fantasypros-accuracy.md).

- `fp_grade.py`: FantasyPros' in-season and draft accuracy methods, as far as they can be copied without the other experts.
- `prep.py`: loaders (nflverse stats, FantasyPros consensus archive, Sleeper projections as a yardstick).
- `run_weekly.py`, `run_draft.py`: grade weekly / draft rankings against consensus.
- `experiment.py`, `tune.py`, `combo.py`: weekly model variants (2021-2025, each season trained on earlier seasons only).
- `fresh.py`: the final recipe on 2026 weeks 1-12 (picked before this was run).
- `topdown.py`, `fresh_topdown.py`: team-first (Thorman-style) volume features; results in docs/backtests/top-down-rankings.md.

Data (local only, never committed):
- FantasyPros consensus (ECR) history: DynastyProcess' public archive `db_fpecr.parquet`
  (raw.githubusercontent.com/dynastyprocess/data/master/files/), ids from `db_playerids.csv` in the same folder.
  Used ONLY as the yardstick to grade against. Nothing from FantasyPros goes into our rankings.
- Sleeper's stored weekly projections: `research/weekly/fetch_sleeper.py` (yardstick only).
- nflverse stats, injuries, snaps, play-by-play: downloaded by `packages/projections` into `~/.cache/fdl-proj`.

```bash
python packages/projections/scripts/backtest_season.py bt/
python research/fp-accuracy/experiment.py bt/season-preds.csv ecr_weekly.parquet actual.parquet exp/ --variants v2,v2walk,v3
python research/fp-accuracy/tune.py exp/rows.parquet ecr_weekly.parquet actual.parquet base,final,v4
python packages/projections/scripts/backtest_season.py bt26/ --first 2026 --last 2026
python research/fp-accuracy/fresh.py bt/season-preds.csv bt26/season-preds.csv ecr_weekly.parquet
python research/fp-accuracy/run_draft.py bt/season-preds.csv db_fpecr.parquet db_playerids.csv actual.parquet
```
(`ecr_weekly.parquet` / `actual.parquet`: `prep.weekly_ecr(...)` and `prep.actual(range(2021, 2026))`.)
