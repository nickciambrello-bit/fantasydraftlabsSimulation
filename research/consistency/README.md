# Consistency rating research (research only)

No app code uses this folder. Results: [docs/backtests/consistency.md](../../docs/backtests/consistency.md). Raw output: `results/`.

- `rating.py`: the rating. Raw = sd / average of a player's weekly points. Rating = how steady he is compared with players
  who score as much at his position (gap from a per-position line of log(sd/avg) on log(avg)), 0-100 within position.
- `draft.py`: is it a lasting trait, did steadier players beat their draft price, and a replay of 4,202 real Sleeper drafts
  (2022-2025) with the rating added to the board at several strengths, graded on points and on weekly all-play wins.
- `weekly.py`: adds the rating to the weekly blend (average and floor/ceiling), fitted leaving each season out.

```bash
pip install -r packages/projections/requirements.txt
python -I research/consistency/draft.py research/many-leagues/data out/
python packages/projections/scripts/backtest_season.py bt/ --first 2019
python packages/projections/scripts/backtest_weekly.py bt/season-preds.csv bt/
python research/weekly/fetch_sleeper.py sl/sleeper-weekly.csv          # needs api.sleeper.app; never commit the output
python -I research/consistency/weekly.py bt/weekly-preds-all.csv sl/sleeper-weekly.csv out/
```
