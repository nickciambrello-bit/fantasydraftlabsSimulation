# Signal or noise? research

How much of a player's early-season surprise (workload, efficiency, touchdowns) carries into the rest of the season. Results: [docs/backtests/signal-or-noise.md](../../docs/backtests/signal-or-noise.md). Feeds only the explanation card on the player pop-up (`apps/web/data/signal-noise.json`).

```bash
pip install pandas numpy
python research/signal-noise/fetch.py /tmp/son              # needs api.sleeper.app; raw data stays local
python research/signal-noise/backtest.py /tmp/son out.md apps/web/data/signal-noise.json
```
