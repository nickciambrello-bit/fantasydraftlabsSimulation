# packages/projections: our own fantasy projections

Python (numpy, pandas, scikit-learn). Free data only. Method, results and plain-English summary: [docs/projections/README.md](../../docs/projections/README.md). Sources and their terms: [docs/projections/data-sources-and-going-public.md](../../docs/projections/data-sources-and-going-public.md).

| Path | What it is |
|---|---|
| `fdl_proj/sources/` | One plug-in per data source (nflverse, Sleeper, FantasyPros placeholder), each with its terms in a `SourceInfo` |
| `fdl_proj/features.py` | Player-season features known before the season (last 3 seasons, team shares, depth chart, age, draft pick, team/coach changes, vacated volume) |
| `fdl_proj/model.py` | Season model: opportunity (learned) x efficiency (shrunk to the mean) x games, with a team-volume check |
| `fdl_proj/weekly.py` | Weekly model: preseason number + season so far + Vegas team total + opponent + injury report |
| `fdl_proj/ranges.py` | Floors and ceilings calibrated on our own past misses |
| `fdl_proj/report.py`, `report_data.py`, `supa.py` | Weekly Matchup Report shared layer: defense vs position, player usage, game environment, notes; saved to Supabase by version (docs/weekly-report/README.md) |
| `scripts/weekly_report.py` | Builds (and with `--upload` saves) the report's shared layer for a season's weeks |
| `scripts/build.py` | Builds `packages/engine/data/our-projections.json` (run daily by the "Projections" workflow) |
| `scripts/backtest_season.py` | Projects 2018-2025 from earlier seasons only and grades them; writes the file the draft replay uses |
| `scripts/backtest_weekly.py` | Same for every week 2021-2025 |
| `tests/` | Offline tests (`python -m unittest discover -s packages/projections/tests`), run in CI |

```bash
pip install -r packages/projections/requirements.txt
python packages/projections/scripts/build.py out.json              # today's projections
python packages/projections/scripts/backtest_season.py bt/          # season backtest
python packages/projections/scripts/backtest_weekly.py bt/season-preds.csv bt/
python research/many-leagues/replay.py research/many-leagues/data replay.json --seasons 2022,2023,2024,2025 --own bt/own-projections.json
```

Downloads are cached in `~/.cache/fdl-proj` (set `FDL_CACHE` to change it).
