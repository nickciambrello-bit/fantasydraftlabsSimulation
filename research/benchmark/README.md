# Benchmark vs Sleeper, ESPN and Yahoo (research only)

Results and the claims they support: [docs/backtests/beat-the-sites.md](../../docs/backtests/beat-the-sites.md). Aggregate tables: `results/`.

- `fetch_espn.py`: ESPN's stored weekly projections, preseason season projections and rank fields (public feed, needs `lm-api-reads.fantasy.espn.com`).
- `espn_to_replay.py`: ESPN preseason projections -> the draft replay's projection format (`research/many-leagues/replay.py --own`).
- `draft_accuracy.py`: preseason rankings vs real seasons (Sleeper ADP, ESPN, our model).
- `weekly_benchmark.py`: weekly projections vs real scores (ESPN, Sleeper, our model, the app's blend, and a three-source try).
- `fetch_fp_adp.py`: FantasyPros' archived ADP by host (incl. Yahoo). Without a FantasyPros sign-in it only returns 5 players, so it wasn't used.

Raw ESPN, Sleeper and FantasyPros numbers are for local research only: never commit them.
