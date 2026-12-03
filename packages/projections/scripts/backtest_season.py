"""Season backtest: project every season from earlier seasons only, then grade.

  python scripts/backtest_season.py OUT_DIR [--first 2018] [--last 2025] [--adp-dir research/many-leagues/data]

Writes:
  OUT_DIR/season-preds.csv     every player's projection and what happened
  OUT_DIR/own-projections.json {season: {sleeper_id: [std, rec, pass_td]}} for research/many-leagues/replay.py --own
  OUT_DIR/ranges.json          calibrated floor/ceiling multipliers (see fdl_proj/ranges.py)
  OUT_DIR/season-accuracy.md   accuracy table vs the market (ADP) and simple baselines
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fdl_proj.dataset import build_table  # noqa: E402
from fdl_proj.model import SeasonModel, score, std_points  # noqa: E402
from fdl_proj.ranges import fit_ranges  # noqa: E402

STAT = ["passing_yards", "passing_tds", "passing_interceptions", "rushing_yards", "rushing_tds", "receiving_yards",
        "receiving_tds", "fumbles_lost", "receptions"]


def spearman(a, b):
    return float(pd.Series(a).rank().corr(pd.Series(b).rank()))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--first", type=int, default=2018)
    ap.add_argument("--last", type=int, default=2025)
    ap.add_argument("--train-from", type=int, default=2015)
    ap.add_argument("--adp-dir", default=os.path.join(os.path.dirname(__file__), "../../../research/many-leagues/data"))
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    rows, _, ps, _ = build_table(a.train_from, a.last, a.train_from - 3)
    rows["sleeper_id"] = pd.to_numeric(rows["sleeper_id"], errors="coerce").astype("Int64").astype(str)
    preds = []
    for s in range(a.first, a.last + 1):
        m = SeasonModel().fit(rows[rows["season"] < s])
        te = rows[rows["season"] == s]
        pr = m.predict(te)
        pr["actual_half"] = score(pd.DataFrame({c: te["y_" + c].values for c in STAT}), 0.5).values
        pr["actual_games"] = te["y_games"].values
        pr["proj_half"] = score(pr, 0.5).values
        pr["proj_std"] = std_points(pr).values
        preds.append(pr)
        print(s, "done", file=sys.stderr, flush=True)
    p = pd.concat(preds, ignore_index=True)
    # market (ADP) for the seasons we have it, mapped by Sleeper id
    p["adp"] = np.nan
    for s in sorted(p["season"].unique()):
        f = os.path.join(a.adp_dir, f"players-{s}.json.gz")
        if os.path.exists(f):
            pl = json.load(gzip.open(f, "rt"))
            adp = {k: v["adp"].get("adp_half_ppr") for k, v in pl.items()}
            sel = p["season"] == s
            p.loc[sel, "adp"] = pd.to_numeric(p.loc[sel, "sleeper_id"].map(adp), errors="coerce").astype(float)
    p.to_csv(os.path.join(a.out, "season-preds.csv"), index=False)
    own = {}
    for s, g in p.groupby("season"):
        g = g[g["sleeper_id"] != "<NA>"]
        own[str(s)] = {sid: [round(x, 2), round(r, 2), round(t, 2)] for sid, x, r, t in
                       zip(g["sleeper_id"], g["proj_std"], g["receptions"], g["passing_tds"])}
    json.dump(own, open(os.path.join(a.out, "own-projections.json"), "w"))
    rng = fit_ranges(p)
    json.dump(rng, open(os.path.join(a.out, "ranges.json"), "w"), indent=1)
    report(p, a.out)


def market_curve(p):
    """Points a player at each positional ADP rank scored in OTHER seasons (same idea as the dossier backtest)."""
    a = p[p["adp"] < 999].copy()
    a["prk"] = a.groupby(["season", "position"])["adp"].rank(method="first")
    out = pd.Series(np.nan, index=p.index)
    for s in a["season"].unique():
        o = a[a["season"] != s].groupby(["position", "prk"])["actual_half"].mean()
        sm = o.groupby(level=0).transform(lambda x: x.rolling(7, center=True, min_periods=1).mean())
        t = a[a["season"] == s]
        out.loc[t.index] = [sm.get((q, r), np.nan) for q, r in zip(t["position"], t["prk"])]
    return out


def report(p, out):
    p = p.copy()
    p["market"] = market_curve(p)
    rel = p[(p["adp"] <= 200) & p["market"].notna()].copy()
    rel["blend50"] = 0.5 * rel["proj_half"] + 0.5 * rel["market"]
    lines = ["# Season projections: accuracy (half-PPR season points)", "",
             f"Players with Sleeper ADP 1-200, seasons {int(rel.season.min())}-{int(rel.season.max())} ({len(rel)} player-seasons). "
             "Each season projected only from earlier seasons. 'Market' = what players at that positional ADP rank scored in other seasons. "
             "Note: Sleeper's ADP is a late-preseason snapshot, so the market column has a small head start.", "",
             "| Projection | Mean miss (pts) | Bias | Correlation | Rank correlation within position |", "|---|---|---|---|---|"]
    for c, name in (("proj_half", "Ours"), ("market", "Market (ADP)"), ("blend50", "50/50 blend")):
        e = rel[c] - rel["actual_half"]
        rk = np.mean([spearman(g[c], g["actual_half"]) for _, g in rel.groupby(["season", "position"])])
        lines.append(f"| {name} | {e.abs().mean():.1f} | {e.mean():+.1f} | {np.corrcoef(rel[c], rel['actual_half'])[0, 1]:.3f} | {rk:.3f} |")
    lines += ["", "By position (rank correlation):", "", "| Position | Ours | Market | Blend |", "|---|---|---|---|"]
    for pos in ("QB", "RB", "WR", "TE"):
        x = rel[rel["position"] == pos]
        v = [np.mean([spearman(g[c], g["actual_half"]) for _, g in x.groupby("season")]) for c in ("proj_half", "market", "blend50")]
        lines.append(f"| {pos} | {v[0]:.3f} | {v[1]:.3f} | {v[2]:.3f} |")
    open(os.path.join(out, "season-accuracy.md"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
