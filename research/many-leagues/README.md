# Many-league dossier backtest (research only)

No app code uses this folder. Results: `docs/backtests/dossier-many-leagues.md`.

- `crawl.py`: crawls real Sleeper leagues' drafts + season ADP/projections/weekly points (GitHub Actions workflow "Many-league crawl"; Sleeper isn't reachable from the research sandbox). Output in `data/` is anonymised.
- `replay.py`: approach 1, hands seats in real drafts to dossier bots.
- `sim.py`: approach 2, simulated leagues with calibrated opponent bots.
- `common.py`: shared scoring, dossier values and the bot.
- `results/`: raw outputs from the 2026-12-03 run.
- `replay.py --own FILE` adds our own projections (from `packages/projections/scripts/backtest_season.py`); result of the 2026-12-03 run: `results/replay-own-projections.txt`, summary in `docs/projections/README.md`.
