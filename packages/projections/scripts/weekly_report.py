"""Builds the shared layer of the Weekly Matchup Report and (optionally) saves it to Supabase.

    python packages/projections/scripts/weekly_report.py --season 2026 --weeks 1-18 --out /tmp/wr
    python packages/projections/scripts/weekly_report.py --season 2026 --weeks 1-18 --upload   # needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY

Report week W uses only games before W, so filling a whole season rebuilds each past week as it would have looked
that Tuesday (apart from later stat corrections). Saving is safe to run twice: a row is only written when its
content changed, as a new version; nothing is overwritten. Each run is logged in weekly_report_runs.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import traceback

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fdl_proj.report import VERSION, build_week, offense_games  # noqa: E402
from fdl_proj.report_data import Inputs, player_frame  # noqa: E402


def parse_weeks(s: str) -> list[int]:
    out = []
    for part in s.split(","):
        a, _, b = part.partition("-")
        out += list(range(int(a), int(b or a) + 1))
    return out


def build(season: int, weeks: list[int], refresh: bool = False):
    inp = Inputs(season, refresh=refresh)
    pf = player_frame(inp, season)
    try:
        pf_last = player_frame(inp, season - 1)
    except Exception:
        pf_last = None
    sched = inp.schedule()
    og = offense_games(pf)
    og_last = offense_games(pf_last) if pf_last is not None else None
    data_as_of = max(v for v in inp.timestamps.values() if v) if inp.timestamps else None
    ranks_by_week: dict[int, dict] = {}
    result = {}
    for w in range(1, max(weeks) + 1):  # earlier weeks are needed for the good/bad matchup splits
        wk = build_week(pf, og, og_last, sched, season, w, ranks_by_week, data_as_of)
        if w in weeks:
            result[w] = wk
    return result, inp


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--season", type=int, required=True)
    ap.add_argument("--weeks", default="1-18")
    ap.add_argument("--out", help="folder for JSON copies of every table")
    ap.add_argument("--upload", action="store_true")
    ap.add_argument("--refresh", action="store_true", help="re-download every source")
    ap.add_argument("--job", default="manual")
    a = ap.parse_args()
    weeks = parse_weeks(a.weeks)
    store = None
    run_id = None
    if a.upload:
        from fdl_proj.supa import Store
        store = Store.from_env()
        run_id = store.start_run(a.job, a.season, weeks, VERSION)
    try:
        result, inp = build(a.season, weeks, a.refresh)
        written = {}
        if a.out:
            os.makedirs(a.out, exist_ok=True)
        for w, tables in result.items():
            if a.out:
                with open(os.path.join(a.out, f"week-{w:02d}.json"), "w") as f:
                    json.dump(tables, f, default=str)
            if store:
                for name, rows in tables.items():
                    written[name] = written.get(name, 0) + store.save(name, rows, a.season, w)
        summary = {"weeks": weeks, "rows_written": written, "sources": inp.timestamps,
                   "unlinked_players": inp.unlinked, "model_version": VERSION}
        print(json.dumps(summary, indent=1, default=str))
        if store:
            store.finish_run(run_id, "success", summary)
    except Exception as e:
        if store:
            store.finish_run(run_id, "failed", {"error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-2000:]})
        raise


if __name__ == "__main__":
    main()
