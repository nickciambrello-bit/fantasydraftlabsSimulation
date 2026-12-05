"""Grade averages of saved tune runs (research only).  python combo.py ECR ACTUAL name1,name2[,...] [to_date_share]"""
import sys
import numpy as np
import pandas as pd
import fp_grade as fg, prep

e = pd.read_parquet(sys.argv[1]); e = e[e.season.between(2021, 2025)]
a = pd.read_parquet(sys.argv[2]); played = set(zip(a.season, a.week, a.gsis_id))
names = sys.argv[3].split(","); w = float(sys.argv[4]) if len(sys.argv) > 4 else 0.0
ps = [pd.read_parquet(f"/tmp/exp/tune-{n}.parquet") for n in names]
p = ps[0].copy()
p["model"] = np.mean([x.model.values for x in ps], axis=0)
p["score"] = (1 - w) * p.model + w * p.to_date.fillna(p.model)
pl = np.array([(s, wk, x) in played for s, wk, x in zip(p.season, p.week, p.gsis_id)])
p.loc[~pl, "score"] = -1
er = e.assign(expert="ECR", rank=np.where([(s, wk, x) in played for s, wk, x in zip(e.season, e.week, e.gsis_id)], e.ecr_rank, e.ecr_rank + 1000))
g = fg.grade(pd.concat([prep.to_ranks(p, "combo"), er[["season", "week", "position", "gsis_id", "expert", "rank"]]]), a, e)
print(sys.argv[3], w, fg.summary(g).to_string(index=False))
piv = g.pivot_table(index=["season", "week", "position"], columns="expert", values="gap")
d = (piv["combo"] - piv["ECR"]).values
bs = [np.random.default_rng(i).choice(d, len(d)).sum() / piv["ECR"].sum() * 100 for i in range(2000)]
print("bootstrap 90% range of gap vs ECR (%):", np.round(np.percentile(bs, [5, 95]), 2))
print(g.pivot_table(index="season", columns="expert", values="gap", aggfunc="sum").round(0).to_string())
