"""Quick weekly-model tuning on the cached rows, graded FantasyPros-style with inactives known (research only).
  python tune.py ROWS.parquet ECR_WEEKLY.parquet ACTUAL.parquet"""
import os, sys, time
import numpy as np
import pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "packages", "projections"))
import fp_grade as fg, prep  # noqa
from fdl_proj.weekly import FEATS_V3, WeeklyModel  # noqa

rows = pd.read_parquet(sys.argv[1]); e = pd.read_parquet(sys.argv[2]); e = e[e.season.between(2021, 2025)]
a = pd.read_parquet(sys.argv[3]); played = set(zip(a.season, a.week, a.gsis_id))
slots = fg.slot_points(a)
std_half = rows.std_pts + 0.5 * rows.std_rec
rows["to_date"] = np.where(rows.n > 0, (4 * (rows.pre_pts + 0.5 * rows.pre_rec).fillna(std_half) + rows.n * std_half.fillna(0)) / (4 + rows.n),
                           rows.pre_pts + 0.5 * rows.pre_rec)


def run(name, feats=FEATS_V3, params=None, post=None, by_pos=False):
    t = time.time(); out = []
    for s in range(2021, 2026):
        tr, te = rows[rows.season < s], rows[rows.season == s].copy()
        if by_pos:
            te["model"] = np.nan
            for p in ("QB", "RB", "WR", "TE"):
                m = WeeklyModel(feats); m.params = params; m.fit(tr[tr.position == p])
                pr = m.predict(te[te.position == p]); te.loc[te.position == p, "model"] = (pr.p_std + 0.5 * pr.p_rec).values
        else:
            m = WeeklyModel(feats); m.params = params; m.fit(tr)
            pr = m.predict(te); te["model"] = (pr.p_std + 0.5 * pr.p_rec).values
        out.append(te)
    p = pd.concat(out, ignore_index=True)
    p["score"] = post(p) if post else p.model
    g = p[p.played & (p.inj < 3) & (p.walk_on == 0)]
    rm = float(np.sqrt(((p.loc[g.index, "score"] - g.half) ** 2).mean()))
    pl = np.array([(s, w, x) in played for s, w, x in zip(p.season, p.week, p.gsis_id)])
    p.loc[~pl, "score"] = -1
    r = pd.concat([prep.to_ranks(p, name), e.assign(expert="ECR", rank=np.where(
        [(s, w, x) in played for s, w, x in zip(e.season, e.week, e.gsis_id)], e.ecr_rank, e.ecr_rank + 1000))[
        ["season", "week", "position", "gsis_id", "expert", "rank"]]])
    gr = fg.grade(r, a, e, slots)
    sm = fg.summary(gr).set_index("expert")
    print(f"{name:28s} gap {sm.loc[name,'gap']:.0f} vs ECR {sm.loc[name,'vs_base_pct']:+.2f}% beat {sm.loc[name,'beat_base_share']:.2f} "
          f"rmse {rm:.4f} ({time.time()-t:.0f}s)", flush=True)
    p.to_parquet(f"/tmp/exp/tune-{name}.parquet")
    return p


if __name__ == "__main__":
    which = sys.argv[4].split(",") if len(sys.argv) > 4 else ["base"]
    if "base" in which: run("v3")
    if "slow" in which: run("v3 slow", params=dict(learning_rate=0.025, max_iter=600, min_samples_leaf=150))
    if "blend" in which:
        run("v3 +20% to-date", post=lambda p: 0.8 * p.model + 0.2 * p.to_date.fillna(p.model))
    if "pos" in which: run("v3 by position", by_pos=True)
    if "deep" in which: run("v3 leaf200", params=dict(min_samples_leaf=200, max_leaf_nodes=15))
    for w in (0.3, 0.4, 0.5):
        if f"b{int(w*100)}" in which:
            run(f"v3 +{int(w*100)}% to-date", post=lambda p, w=w: (1 - w) * p.model + w * p.to_date.fillna(p.model))
    if "l3" in which:
        run("v3 +20% to-date +10% l3", post=lambda p: 0.7 * p.model + 0.2 * p.to_date.fillna(p.model) + 0.1 * p.l3_pts.fillna(p.model))
    if "v4" in which or "v4b" in which:
        from fdl_proj.sources import nflverse
        from fdl_proj.weekly import FEATS_V4, add_qb_out, add_redzone
        rz = pd.concat([nflverse.redzone(s) for s in range(2018, 2026)], ignore_index=True)
        rows = add_qb_out(add_redzone(rows, rz))
        rows.to_parquet("/tmp/exp/rows-v4.parquet")
        print("rz coverage", rows.rz_tgt_sh.notna().mean().round(3), "qb_out", rows.qb_out.mean().round(3))
        run("v4", feats=FEATS_V4)
        run("v4 +20% to-date", feats=FEATS_V4, post=lambda p: 0.8 * p.model + 0.2 * p.to_date.fillna(p.model))
        run("v4 leaf200", feats=FEATS_V4, params=dict(min_samples_leaf=200, max_leaf_nodes=15))
    if "final" in which:
        run("final", params=dict(min_samples_leaf=200, max_leaf_nodes=15), post=lambda p: 0.8 * p.model + 0.2 * p.to_date.fillna(p.model))
