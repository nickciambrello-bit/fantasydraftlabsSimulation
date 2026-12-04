# Boom / bust odds and risk tags (research)

Results: [docs/backtests/boom-bust.md](../../docs/backtests/boom-bust.md). App code: `packages/engine/src/projections/boomBust.ts`, data `packages/engine/data/boom-bust.json`.

```bash
pip install -r packages/projections/requirements.txt
python packages/projections/scripts/backtest_season.py bt/ --first 2019 --last 2025       # -> bt/season-preds.csv (with Sleeper ADP)
python research/boom-bust/boom_bust.py bt/season-preds.csv out/                           # odds, tag tests, boom-bust.json, replay attrs
for a in base tags upside; do                                                              # attrs-base = attrs-tags without f_sig
  STRATS=adp,mktadj:need python research/many-leagues/replay.py research/many-leagues/data out/replay-$a.json \
    --seasons 2022,2023,2024,2025 --attrs out/attrs-$a.json
done
```

`results/` holds the 2026-12-04 run.
