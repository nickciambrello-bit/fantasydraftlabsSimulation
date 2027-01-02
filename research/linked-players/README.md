# Linked players research

How much teammates' and opponents' fantasy weeks move together, and whether linking them in the matchup sim makes win odds more accurate. Results: [docs/backtests/linked-players.md](../../docs/backtests/linked-players.md).

```bash
pip install pandas numpy scipy
python3 research/linked-players/fetch.py /tmp/links/sleeper-games.csv                 # needs api.sleeper.app; raw data stays local
python3 research/linked-players/measure.py /tmp/links/sleeper-games.csv --by-season     # the link table, season by season
python3 research/linked-players/measure.py /tmp/links/sleeper-games.csv --links packages/engine/data/player-links.json
for y in 2021 2022 2023 2024 2025; do
  python3 research/linked-players/measure.py /tmp/links/sleeper-games.csv --exclude $y --links /tmp/links/links-no-$y.json
done
for y in 2021 2022 2023 2024 2025; do python3 research/start-sit/crawl.py $y 300; done      # real leagues' matchups
# 4 shards in parallel, then merge (about an hour at 10,000 sims)
for i in 0 1 2 3; do SIMS=10000 SHARD=$i/4 ROWS_OUT=/tmp/bt/rows-$i.json \
  pnpm --filter @fantasy-labs/web exec vite-node scripts/backtest-linked-players.ts -- 2021 2022 2023 2024 2025 & done; wait
pnpm --filter @fantasy-labs/web exec vite-node scripts/backtest-linked-players.ts -- --merge /tmp/bt/rows-*.json
```

`results/` holds the measured links (pooled and by season) and the backtest output. Raw Sleeper numbers are not committed.
