# Steals and busts vs ADP (research only)

Results: `docs/backtests/steals-and-busts.md`. Run 2026-12-28. Scripts were run from a scratch folder
(`/tmp/sd`); paths at the top of each script point there.

1. Fetch: JandO league chain (league, draft picks) and, per season 2020-2026, Sleeper season projections (ADP)
   and weekly stats weeks 1-17 from api.sleeper.app into `/tmp/sd/data`.
2. `fdl_proj.dataset.build_table(2018, 2026, 2015)` (packages/projections) -> `/tmp/sd/rows.pkl` (draft-day features).
3. `build.py` -> player-season points (weeks 1-16, half PPR) + ADP. `patterns.py` -> steal/bust groups and their traits.
4. `resid.py` -> points vs ADP price (market curve from other seasons) for each trait, per season. `pace.py`, `hurt.py`, `reach.py`: follow-ups.
5. `attrs.py`, `attrs2.py` -> price-fix files for `research/many-leagues/replay.py --attrs` (factors fitted leave-one-season-out).
6. Replay: `STRATS=adp,market:need,mktadj:need python research/many-leagues/replay.py DATA OUT --seasons 2022,2023,2024,2025,2026 --attrs FILE`.
   2026 drafts: `research/many-leagues/data/drafts-2026.json.gz` (1,140 real Sleeper snake drafts, crawled 2026-12-28 with crawl.py).
