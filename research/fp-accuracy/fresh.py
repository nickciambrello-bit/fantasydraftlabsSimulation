"""Fresh test on 2026 (weeks so far): models trained on 2018-2025 only, graded FantasyPros-style vs ECR (research only).
  python fresh.py SEASON_PREDS_2018_2025.csv SEASON_PREDS_2026.csv ECR_WEEKLY.parquet
The final recipe was picked on 2021-2025 BEFORE this was run: v3 features, walk-ons, min_samples_leaf 200 / 15 leaves,
20% season-to-date average."""
import os, sys
import numpy as np
import pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "packages", "projections"))
sys.path.insert(0, os.path.join(HERE, "..", "..", "packages", "projections", "scripts"))
import fp_grade as fg, prep  # noqa
from backtest_weekly import preseason_table  # noqa
from fdl_proj.dataset import load_history  # noqa
from fdl_proj.sources import nflverse  # noqa
from fdl_proj.weekly import (FEATS_V2, FEATS_V3, FEATS_V4, PlayModel, WeeklyModel, add_qb_out, add_redzone, build_week_rows,  # noqa
                             defense_allowed, vegas, weekly_points)

a26 = prep.actual([2026])
old = pd.read_parquet("/tmp/exp/rows-v4.parquet")
pre = preseason_table(pd.read_csv(sys.argv[2], dtype={"sleeper_id": str}))
weekly, _, _ = load_history(2025, 2026)
wp = weekly_points(weekly)
vg, dfa = vegas(nflverse.schedules()), defense_allowed(wp)
inj = nflverse.injuries(2026); inj["season"] = 2026
new = build_week_rows(2026, pre, wp, vg, dfa, inj, range(1, 14), nflverse.snap_counts(2026), with_walk_ons=True)
try:
    rz = nflverse.redzone(2026)
except Exception as ex:
    print("no 2026 pbp", ex); rz = None
new = add_qb_out(add_redzone(new, rz))
new["sleeper_id"] = new["sleeper_id"].astype(str)
done = a26.groupby("week").size()
new = new[new.week.isin(done[done >= 250].index)]  # only weeks whose games are all in the stats
for r in (old, new):
    sh = r.std_pts + 0.5 * r.std_rec
    ph = r.pre_pts + 0.5 * r.pre_rec
    r["to_date"] = np.where(r.n > 0, (4 * ph.fillna(sh) + r.n * sh.fillna(0)) / (4 + r.n), ph)
a = prep.actual([2026]); played = set(zip(a.season, a.week, a.gsis_id))
e = pd.read_parquet(sys.argv[3]); e = e[(e.season == 2026) & (e.week <= new.week.max())]
tr = old[old.season <= 2025]
cfg = {"v2 (live today)": (FEATS_V2, None, 0.0, False), "final: v3 leaf200 +20% to-date": (FEATS_V3, dict(min_samples_leaf=200, max_leaf_nodes=15), 0.2, True),
       "v4 leaf200 +20% to-date": (FEATS_V4, dict(min_samples_leaf=200, max_leaf_nodes=15), 0.2, True)}
ranks_fri, ranks_sun = [], []
pm = PlayModel().fit(tr)
for name, (feats, params, w, walk) in cfg.items():
    t = tr if walk else tr[tr.walk_on == 0]
    te = (new if walk else new[new.walk_on == 0]).copy()
    m = WeeklyModel(feats); m.params = params; m.fit(t)
    pr = m.predict(te)
    te["model"] = (pr.p_std + 0.5 * pr.p_rec).values
    te["score"] = (1 - w) * te.model + w * te.to_date.fillna(te.model)
    g = te[te.played & (te.inj < 3) & (te.walk_on == 0)]
    print(f"{name}: RMSE played {np.sqrt(((g.score - g.half) ** 2).mean()):.4f}")
    te_f = te.copy(); te_f["score"] = te.score * pm.predict(te)
    ranks_fri.append(prep.to_ranks(te_f, name))
    pl = np.array([(s, wk, x) in played for s, wk, x in zip(te.season, te.week, te.gsis_id)])
    te.loc[~pl, "score"] = -1
    ranks_sun.append(prep.to_ranks(te, name))
er = e.assign(expert="ECR", rank=e.ecr_rank)[["season", "week", "position", "gsis_id", "expert", "rank"]]
ers = er.copy(); ers["rank"] = np.where([(s, wk, x) in played for s, wk, x in zip(e.season, e.week, e.gsis_id)], er["rank"], er["rank"] + 1000)
slots = fg.slot_points(pd.read_parquet(os.environ.get("ACTUAL_HIST", "/tmp/fp/actual.parquet")))
for lab, rr, base in (("Friday (ours x chance he plays, ECR Friday)", ranks_fri + [er], er), ("Sunday (inactives known to both)", ranks_sun + [ers], ers)):
    g = fg.grade(pd.concat(rr), a, e, slots)
    print("\n##", lab, "2026 weeks", int(e.week.min()), "-", int(e.week.max()))
    print(fg.summary(g).to_string(index=False))
