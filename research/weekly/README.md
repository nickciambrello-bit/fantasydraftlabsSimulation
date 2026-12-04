# Weekly projections research

Ours vs Sleeper's stored weekly projections vs a blend, graded on real scores. Results: [docs/backtests/weekly-projections.md](../../docs/backtests/weekly-projections.md).

```bash
pip install -r packages/projections/requirements.txt
python packages/projections/scripts/backtest_season.py bt/
python packages/projections/scripts/backtest_weekly.py bt/season-preds.csv bt/            # -> bt/weekly-preds-all.csv
python packages/projections/scripts/build.py out.json --all-weeks bt/this-season.csv       # optional: this season so far
python research/weekly/fetch_sleeper.py sl/sleeper-weekly.csv                              # needs api.sleeper.app
# nflverse snap_counts_{2021..2025}.csv and players.csv into snaps/
python research/weekly/compare.py bt/weekly-preds-all.csv sl/sleeper-weekly.csv snaps snaps/players.csv \
  docs/projections/results/weekly-vs-sleeper.md packages/engine/data/weekly-blend.json \
  packages/engine/data/weekly-ratios.json bt/this-season.csv
```

Sleeper's raw numbers stay on the machine that fetched them (its API is for personal, non-commercial use); only our derived blend weights and range tables are committed.
