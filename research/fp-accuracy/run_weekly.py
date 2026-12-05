"""Grade our weekly rankings (and Sleeper's, as a yardstick) against FantasyPros consensus, FantasyPros-style.

  python run_weekly.py WEEKLY_PREDS_ALL.csv ECR_WEEKLY.parquet ACTUAL.parquet [SLEEPER_RANKS.parquet] [--variants a,b]
"""
import sys
import numpy as np
import pandas as pd
import fp_grade as fg
import prep


def ours(p: pd.DataFrame, how: str) -> pd.DataFrame:
    d = p.copy()
    d["score"] = d["model"]
    if how in ("injury", "v2"):
        # rankings are about expected points, not "if he plays": discount by the chance he plays
        d["score"] = d["score"] * d["inj"].map({0: 1.0, 1: 0.93, 2: 0.25, 3: 0.0}).fillna(1.0)
    return prep.to_ranks(d, "Ours " + how)


def main():
    preds, ecr_f, act_f = sys.argv[1:4]
    extra = [a for a in sys.argv[4:] if not a.startswith("--")]
    variants = (sys.argv[sys.argv.index("--variants") + 1].split(",") if "--variants" in sys.argv else ["raw", "injury"])
    p = pd.read_csv(preds, dtype={"sleeper_id": str})
    e = pd.read_parquet(ecr_f)
    a = pd.read_parquet(act_f)
    e = e[e.season.isin(p.season.unique())]
    ranks = [e.assign(expert="ECR", rank=e.ecr_rank)[["season", "week", "position", "gsis_id", "expert", "rank"]]]
    ranks += [ours(p, v) for v in variants] + [pd.read_parquet(x) for x in extra]
    r = pd.concat(ranks, ignore_index=True)
    g = fg.grade(r, a, e)
    print(fg.summary(g).to_string(index=False))
    print(g.pivot_table(index="season", columns="expert", values="gap", aggfunc="sum").round(0).to_string())
    print(g.pivot_table(index="position", columns="expert", values="gap", aggfunc="sum").round(0).to_string())
    g.to_parquet("/tmp/fp/g_last.parquet")


if __name__ == "__main__":
    main()
