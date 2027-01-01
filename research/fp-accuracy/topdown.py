"""Team-first ("top-down") weekly features, the way Pat Thorman (Establish the Run) describes building projections:
league trends -> team volume (plays, pace, pass rate) -> player share of that volume, adjusted for Vegas team totals.
Research only: docs/backtests/top-down-rankings.md.

  python topdown.py ROWS.parquet ECR_WEEKLY.parquet ACTUAL.parquet [variants]

Everything is known before kickoff: team numbers are season to date BEFORE the week (shrunk toward last season's
team number and the league average), the opponent's numbers likewise, plus this week's Vegas total and spread.
"""
from __future__ import annotations

import os
import sys
import time

import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "packages", "projections"))
from fdl_proj.teamctx import TD_FEATS, add_topdown, fit_coefs, team_context, team_fp_shares  # noqa: E402,F401
from fdl_proj.teamctx import team_games  # noqa: E402,F401

# ---------------------------------------------------------------- backtest (2021-2025, each season trained on earlier ones)
def main():
    import fp_grade as fg
    import prep
    from fdl_proj.dataset import load_history
    from fdl_proj.weekly import FEATS_V3, PlayModel, WeeklyModel, weekly_points

    rows = pd.read_parquet(sys.argv[1])
    e = pd.read_parquet(sys.argv[2]); e = e[e.season.between(2021, 2025)]
    a = pd.read_parquet(sys.argv[3]); played = set(zip(a.season, a.week, a.gsis_id))
    which = sys.argv[4].split(",") if len(sys.argv) > 4 else ["base", "td"]
    slots = fg.slot_points(a)
    seasons = range(2017, 2026)
    weekly, _, _ = load_history(2018, 2025)
    wp = weekly_points(weekly)
    if "team" not in wp:
        wp["team"] = wp["recent_team"]
    f = "/tmp/exp/rows-td.parquet"
    if os.path.exists(f):
        rows = pd.read_parquet(f)
        coef = eval(open("/tmp/exp/td-coef.txt").read())
    else:
        off, dfn = team_context(seasons)
        coef = fit_coefs(off, dfn, rows[rows.season < 2021], wp, range(2018, 2021))
        print("coef", coef, flush=True)
        open("/tmp/exp/td-coef.txt", "w").write(repr(coef))
        rows = add_topdown(rows, off, dfn, team_fp_shares(wp), coef)
        rows.to_parquet(f)
    print("coverage", rows[["tm_plays", "x_tgt", "x_car", "x_fp"]].notna().mean().round(3).to_dict(), flush=True)
    std_half = rows.std_pts + 0.5 * rows.std_rec
    ph = rows.pre_pts + 0.5 * rows.pre_rec
    rows["to_date"] = np.where(rows.n > 0, (4 * ph.fillna(std_half) + rows.n * std_half.fillna(0)) / (4 + rows.n), ph)
    P = dict(min_samples_leaf=200, max_leaf_nodes=15)

    def run(name, feats, post_w=0.2, extra=None, seeds=(0,)):
        t = time.time(); out = []
        for s in range(2021, 2026):
            tr, te = rows[rows.season < s], rows[rows.season == s].copy()
            ps = []
            for sd in seeds:
                m = WeeklyModel(feats); m.params = {**P, "random_state": sd}; m.fit(tr)
                pr = m.predict(te); ps.append((pr.p_std + 0.5 * pr.p_rec).values)
            te["model"] = np.mean(ps, axis=0)
            te["p_play"] = PlayModel().fit(tr).predict(te)
            out.append(te)
        p = pd.concat(out, ignore_index=True)
        p["pts"] = (1 - post_w) * p.model + post_w * p.to_date.fillna(p.model)
        if extra is not None:
            p["pts"] = extra(p)
        g = p[p.played & (p.inj < 3) & (p.walk_on == 0)]
        rm = float(np.sqrt(((g.pts - g.half) ** 2).mean()))
        res = {}
        for label, sun in (("Fri", False), ("Sun", True)):
            q = p.copy()
            q["score"] = q.pts * np.where(q.inj >= 3, 0, q.p_play)
            ee = e.copy()
            if sun:
                pl = np.array([(s, w, x) in played for s, w, x in zip(q.season, q.week, q.gsis_id)])
                q.loc[~pl, "score"] = -1
                ee["ecr_rank"] = np.where([(s, w, x) in played for s, w, x in zip(e.season, e.week, e.gsis_id)], e.ecr_rank, e.ecr_rank + 1000)
            r = pd.concat([prep.to_ranks(q, name), ee.assign(expert="ECR", rank=ee.ecr_rank)[["season", "week", "position", "gsis_id", "expert", "rank"]]])
            gr = fg.grade(r, a, e, slots)
            gr.to_parquet(f"/tmp/exp/td-grade-{name}-{label}.parquet")
            sm = fg.summary(gr).set_index("expert")
            res[label] = (sm.loc[name, "vs_base_pct"], sm.loc[name, "beat_base_share"])
            per = gr.pivot_table(index="season", columns="expert", values="gap", aggfunc="sum")
            res[label + "_season"] = ((per[name] / per["ECR"] - 1) * 100).round(2).to_dict()
        print(f"{name:24s} Fri {res['Fri'][0]:+.2f}% (beat {res['Fri'][1]:.2f})  Sun {res['Sun'][0]:+.2f}% (beat {res['Sun'][1]:.2f})  "
              f"rmse {rm:.4f}  Sun by season {res['Sun_season']}  ({time.time()-t:.0f}s)", flush=True)
        p[["season", "week", "gsis_id", "position", "pts", "p_play", "half", "played", "inj"]].to_parquet(f"/tmp/exp/td-pred-{name}.parquet")
        return p

    VOL = ["x_plays", "x_db", "x_rush", "x_tgt", "x_car", "x_att"]
    for sd in (1, 2, 3):
        if f"seed{sd}" in which:
            run(f"current s{sd}", FEATS_V3, seeds=(sd,)); run(f"volume s{sd}", FEATS_V3 + VOL, seeds=(sd,))
    if "avg" in which:
        run("current x5", FEATS_V3, seeds=(0, 1, 2, 3, 4)); run("volume x5", FEATS_V3 + VOL, seeds=(0, 1, 2, 3, 4))
    for w in (0.1, 0.2, 0.3):
        if f"blend{int(w*100)}" in which:
            run(f"x5 +{int(w*100)}% team share", FEATS_V3, seeds=(0, 1, 2, 3, 4),
                extra=lambda p, w=w: (1 - w) * p.pts + w * p.x_fp.fillna(p.pts))
    if "allx5" in which: run("all top-down x5", FEATS_V3 + TD_FEATS, seeds=(0, 1, 2, 3, 4))
    if "base" in which: run("current", FEATS_V3)
    if "td" in which: run("top-down feats", FEATS_V3 + TD_FEATS)
    if "tdonly" in which:
        core = ["pre_pts", "pre_rec", "pre_ptd", "n", "std_pts", "std_rec", "l3_pts", "l3_tgt_sh", "l3_car_sh", "implied", "spread",
                "home", "def_rel", "inj", "prac", "is_qb", "is_rb", "is_wr", "is_te", "week", "snap_l3", "gap", "walk_on"]
        run("top-down core", core + TD_FEATS)
    if "vol" in which:
        run("volume only", FEATS_V3 + ["x_plays", "x_db", "x_rush", "x_tgt", "x_car", "x_att"])
    if "fp" in which:
        run("fp share only", FEATS_V3 + ["fp_share", "x_fp"])
    if "team" in which:
        run("team only", FEATS_V3 + ["tm_plays", "tm_db_rate", "tm_n_db_rate", "tm_n_sec", "tm_proe", "tm_pts", "oppd_plays", "oppd_db_rate", "oppd_pts"])


if __name__ == "__main__":
    main()
