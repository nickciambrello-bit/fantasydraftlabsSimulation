"""Weekly backtest: project every week from what was known before kickoff, then grade.

  python scripts/backtest_weekly.py SEASON_PREDS.csv OUT_DIR [--first-test 2021] [--last 2025]

SEASON_PREDS.csv comes from backtest_season.py (preseason projections made from
earlier seasons only). The weekly model for season S is trained on seasons
before S. Graded on player-weeks where the player played (like any weekly
projection, it answers "how many points if he plays").
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fdl_proj.dataset import load_history  # noqa: E402
from fdl_proj.ranges import weekly_ranges  # noqa: E402
from fdl_proj.sources import nflverse  # noqa: E402
from fdl_proj.weekly import FEATS, FEATS_V2, WeeklyModel, build_week_rows, defense_allowed, vegas, weekly_points  # noqa: E402

REC = 0.5


def preseason_table(p: pd.DataFrame) -> pd.DataFrame:
    g = p["games"].clip(lower=1)
    return pd.DataFrame({
        "gsis_id": p["gsis_id"], "sleeper_id": p["sleeper_id"], "full_name": p["full_name"], "position": p["position"],
        "team": p["team"], "season": p["season"], "depth_rank": p["depth_rank"],
        "pre_pts": p["proj_std"] / g, "pre_rec": p["receptions"] / g, "pre_ptd": p["passing_tds"] / g,
        "pre_att": p["attempts_pg"], "pre_car": p["carries_pg"], "pre_tgt": p["targets_pg"],
    })


def all_rows(pre, first, last):
    weekly, _, _ = load_history(first, last)
    wp = weekly_points(weekly)
    vg = vegas(nflverse.schedules())
    dfa = defense_allowed(wp)
    out = []
    for s in range(first, last + 1):
        inj = nflverse.injuries(s)
        inj["season"] = s
        n = 18 if s >= 2021 else 17
        try:
            snaps = nflverse.snap_counts(s)
        except Exception:
            snaps = None
        out.append(build_week_rows(s, pre, wp, vg, dfa, inj, range(1, n + 1), snaps))
        print("rows", s, file=sys.stderr, flush=True)
    return pd.concat(out, ignore_index=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("preds")
    ap.add_argument("out")
    ap.add_argument("--first-test", type=int, default=2021)
    ap.add_argument("--last", type=int, default=2025)
    ap.add_argument("--v1", action="store_true", help="the v1 feature set (no snap counts / role changes), for before/after")
    a = ap.parse_args()
    p = pd.read_csv(a.preds, dtype={"sleeper_id": str})
    pre = preseason_table(p)
    first = int(pre["season"].min())
    rows = all_rows(pre, first, a.last)
    rows["pre_half"] = rows["pre_pts"] + REC * rows["pre_rec"]
    res = []
    for s in range(a.first_test, a.last + 1):
        m = WeeklyModel(FEATS if a.v1 else FEATS_V2).fit(rows[rows["season"] < s])
        te = rows[(rows["season"] == s)].copy()
        pr = m.predict(te)
        te["model"] = (pr["p_std"] + REC * pr["p_rec"]).values
        res.append(te)
        print("weekly", s, file=sys.stderr, flush=True)
    r = pd.concat(res, ignore_index=True)
    # season-to-date average, shrunk toward the preseason number (4 games of preseason mixed in)
    std_half = r["std_pts"] + REC * r["std_rec"]
    r["to_date"] = np.where(r["n"] > 0, (4 * r["pre_half"] + r["n"] * std_half.fillna(0)) / (4 + r["n"]), r["pre_half"])
    r["actual"] = r["half"]
    g = r[r["played"] & (r["pre_half"] >= 4) & (r["inj"] < 3)].copy()
    os.makedirs(a.out, exist_ok=True)
    # every projected player-week, played or not (for the head-to-head with Sleeper: weekly_compare.py)
    r[["season", "week", "gsis_id", "sleeper_id", "full_name", "position", "team", "opp", "n", "inj", "pre_half", "to_date", "model",
       "actual", "played", "implied", "implied_rel", "spread", "home", "def_rel", "prac", "depth_rank", "l3_pts", "l3_tgt_sh",
       "l3_car_sh", "std_pts", "snap_l1", "snap_l3", "gap", "vac_tgt", "vac_car"]].to_csv(os.path.join(a.out, "weekly-preds-all.csv"), index=False)
    g[["season", "week", "gsis_id", "sleeper_id", "full_name", "position", "pre_half", "to_date", "model", "actual"]].to_csv(
        os.path.join(a.out, "weekly-preds.csv"), index=False)
    json.dump(weekly_ranges(g), open(os.path.join(a.out, "weekly-ranges.json"), "w"), indent=1)
    report(g, a.out)


def report(g, out):
    lines = ["# Weekly projections: accuracy (half-PPR points per player-week)", "",
             f"{len(g):,} player-weeks, seasons {g.season.min()}-{g.season.max()}, players projected for 4+ points a game who played. "
             "Each week uses only what was known before kickoff (stats from earlier weeks, Vegas lines, injury report).", "",
             "| Projection | Mean miss | Bias | Correlation |", "|---|---|---|---|"]
    for c, name in (("pre_half", "Preseason projection only"), ("to_date", "Season-to-date average (shrunk)"), ("model", "Our weekly model")):
        e = g[c] - g["actual"]
        lines.append(f"| {name} | {e.abs().mean():.2f} | {e.mean():+.2f} | {np.corrcoef(g[c], g['actual'])[0, 1]:.3f} |")
    lines += ["", "| Position | Preseason | To date | Model |", "|---|---|---|---|"]
    for pos, x in g.groupby("position"):
        v = [(x[c] - x["actual"]).abs().mean() for c in ("pre_half", "to_date", "model")]
        lines.append(f"| {pos} | {v[0]:.2f} | {v[1]:.2f} | {v[2]:.2f} |")
    open(os.path.join(out, "weekly-accuracy.md"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
