"""2026 fresh check (weeks played so far) of the top-down variants, trained on 2018-2025 only. Research only.
  python fresh_topdown.py ROWS_2018_2025_WITH_TD.parquet SEASON_PREDS_2026.csv ECR_WEEKLY.parquet"""
import os, sys
import numpy as np
import pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "packages", "projections"))
sys.path.insert(0, os.path.join(HERE, "..", "..", "packages", "projections", "scripts"))
import fp_grade as fg, prep, topdown as td  # noqa
from backtest_weekly import preseason_table  # noqa
from fdl_proj.dataset import load_history  # noqa
from fdl_proj.sources import nflverse  # noqa
from fdl_proj.weekly import FEATS_V3, PlayModel, WeeklyModel, build_week_rows, defense_allowed, vegas, weekly_points  # noqa

old = pd.read_parquet(sys.argv[1])
a = prep.actual([2026]); played = set(zip(a.season, a.week, a.gsis_id))
pre = preseason_table(pd.read_csv(sys.argv[2], dtype={"sleeper_id": str}))
weekly, _, _ = load_history(2025, 2026)
wp = weekly_points(weekly)
vg, dfa = vegas(nflverse.schedules()), defense_allowed(wp)
inj = nflverse.injuries(2026); inj["season"] = 2026
new = build_week_rows(2026, pre, wp, vg, dfa, inj, range(1, 19), nflverse.snap_counts(2026), with_walk_ons=True)
done = a.groupby("week").size()
new = new[new.week.isin(done[done >= 250].index)]
off, dfn = td.team_context(range(2025, 2027))
coef = eval(open("/tmp/exp/td-coef.txt").read())
new = td.add_topdown(new, off, dfn, td.team_fp_shares(wp), coef)
new["sleeper_id"] = new["sleeper_id"].astype(str)
for r in (old, new):
    sh = r.std_pts + 0.5 * r.std_rec; ph = r.pre_pts + 0.5 * r.pre_rec
    r["to_date"] = np.where(r.n > 0, (4 * ph.fillna(sh) + r.n * sh.fillna(0)) / (4 + r.n), ph)
e = pd.read_parquet(sys.argv[3]); e = e[(e.season == 2026) & e.week.isin(new.week.unique())]
print("weeks", sorted(new.week.unique()))
slots = fg.slot_points(prep.actual(range(2021, 2026)))
VOL = ["x_plays", "x_db", "x_rush", "x_tgt", "x_car", "x_att"]
play = PlayModel().fit(old).predict(new)
for name, feats, seeds in (("current", FEATS_V3, (0,)), ("current x5", FEATS_V3, (0, 1, 2, 3, 4)),
                           ("volume", FEATS_V3 + VOL, (0,)), ("volume x5", FEATS_V3 + VOL, (0, 1, 2, 3, 4)),
                           ("all top-down", FEATS_V3 + td.TD_FEATS, (0,)), ("all top-down x5", FEATS_V3 + td.TD_FEATS, (0, 1, 2, 3, 4))):
    ps = []
    for sd in seeds:
        m = WeeklyModel(feats); m.params = dict(min_samples_leaf=200, max_leaf_nodes=15, random_state=sd); m.fit(old)
        pr = m.predict(new); ps.append((pr.p_std + 0.5 * pr.p_rec).values)
    q = new.copy()
    q["pts"] = 0.8 * np.mean(ps, axis=0) + 0.2 * q.to_date.fillna(pd.Series(np.mean(ps, axis=0), index=q.index))
    q["score"] = q.pts * np.where(q.inj >= 3, 0, play)
    res = []
    for label, sun in (("Fri", False), ("Sun", True)):
        qq = q.copy(); ee = e.copy()
        if sun:
            pl = np.array([(s, w, x) in played for s, w, x in zip(qq.season, qq.week, qq.gsis_id)])
            qq.loc[~pl, "score"] = -1
            ee["ecr_rank"] = np.where([(s, w, x) in played for s, w, x in zip(ee.season, ee.week, ee.gsis_id)], ee.ecr_rank, ee.ecr_rank + 1000)
        r = pd.concat([prep.to_ranks(qq, name), ee.assign(expert="ECR", rank=ee.ecr_rank)[["season", "week", "position", "gsis_id", "expert", "rank"]]])
        sm = fg.summary(fg.grade(r, a, e, slots)).set_index("expert")
        res.append(f"{label} {sm.loc[name, 'vs_base_pct']:+.2f}% (beat {sm.loc[name, 'beat_base_share']:.2f})")
    print(f"{name:14s}", "  ".join(res), flush=True)
