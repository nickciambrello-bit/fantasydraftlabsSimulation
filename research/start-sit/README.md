# Start/sit strategy backtest (research only)

Results: `docs/backtests/start-sit-strategy.md`.

- `crawl.py SEASON N`: finds N finished Sleeper leagues (8-14 teams, 1 QB, not best ball) by walking out from JandO's managers, and saves every regular-season matchup (each team's roster, starters and points) plus Sleeper's weekly projections. Output `data/SEASON.json.gz` has no league ids, names or usernames, and is not committed (about 1.5 MB per season; re-run the crawl).
- `apps/web/scripts/backtest-start-sit.ts`: for every team-week, builds the highest-projected lineup and the app's "most likely to win" lineup against the opponent's real starters, then grades both with what the players actually scored. Run in parallel with `SHARD=i/4 ROWS_OUT=rows-i.json`, then `--merge rows-*.json`.
