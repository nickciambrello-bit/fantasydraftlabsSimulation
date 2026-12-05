"""Weekly-model experiments graded FantasyPros-style (research only).

  python experiment.py SEASON_PREDS.csv ECR_WEEKLY.parquet ACTUAL.parquet OUT_DIR [--variants v2,v3,...]

Builds every player-week 2018-2025 once (cached in OUT_DIR/rows.parquet), then for each variant trains the weekly model
for season S on seasons before S only (2021-2025), ranks players by expected half-PPR points and grades the ranks the
FantasyPros way (fp_grade.py), with ECR (FantasyPros consensus, Friday snapshot) as the yardstick. Also prints the usual
RMSE on players who played, for the before/after rule.
"""
import os, sys
import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "packages", "projections"))
sys.path.insert(0, os.path.join(HERE, "..", "..", "packages", "projections", "scripts"))
import fp_grade as fg  # noqa: E402
import prep  # noqa: E402
from backtest_weekly import preseason_table  # noqa: E402
from fdl_proj.dataset import load_history  # noqa: E402
from fdl_proj.sources import nflverse  # noqa: E402
from fdl_proj.weekly import FEATS_V2, FEATS_V3, PlayModel, WeeklyModel, build_week_rows, defense_allowed, vegas, weekly_points  # noqa: E402

PLAY = {0: 1.0, 1: 0.93, 2: 0.25, 3: 0.0}  # chance he plays by Friday injury status (refit below)


def rows_all(preds, out):
    f = os.path.join(out, "rows.parquet")
    if os.path.exists(f):
        return pd.read_parquet(f)
    pre = preseason_table(pd.read_csv(preds, dtype={"sleeper_id": str}))
    first = int(pre.season.min())
    weekly, _, _ = load_history(first, 2025)
    wp = weekly_points(weekly)
    vg, dfa = vegas(nflverse.schedules()), defense_allowed(wp)
    res = []
    for s in range(first, 2026):
        inj = nflverse.injuries(s)
        inj["season"] = s
        try:
            sn = nflverse.snap_counts(s)
        except Exception:
            sn = None
        res.append(build_week_rows(s, pre, wp, vg, dfa, inj, range(1, 19 if s >= 2021 else 18), sn, with_walk_ons=True))
        print("rows", s, file=sys.stderr, flush=True)
    r = pd.concat(res, ignore_index=True)
    r["sleeper_id"] = r["sleeper_id"].astype(str)
    r.to_parquet(f)
    return r


def predict(rows, feats, walk, seeds=(0,), params=None):
    d = rows if walk else rows[rows.walk_on == 0]
    out = []
    for s in range(2021, 2026):
        tr, te = d[d.season < s], d[d.season == s].copy()
        ps = []
        for sd in seeds:
            m = WeeklyModel(feats)
            if params:
                m.params = params
            m.seed = sd
            m.fit(tr)
            p = m.predict(te)
            ps.append((p.p_std + 0.5 * p.p_rec).values)
        te["model"] = np.mean(ps, axis=0)
        te["p_play"] = PlayModel().fit(tr).predict(te)
        out.append(te)
    return pd.concat(out, ignore_index=True)


def play_prob(rows):
    """Chance of playing by Friday status, learned from 2018-2020 (before every graded season)."""
    h = rows[rows.season < 2021]
    return h.groupby("inj")["played"].mean().to_dict()


def main():
    preds, ecr_f, act_f, out = sys.argv[1:5]
    variants = sys.argv[sys.argv.index("--variants") + 1].split(",") if "--variants" in sys.argv else ["v2", "v2walk", "v3"]
    os.makedirs(out, exist_ok=True)
    rows = rows_all(preds, out)
    pp = play_prob(rows)
    print("play prob by status", {k: round(v, 3) for k, v in pp.items()})
    e = pd.read_parquet(ecr_f)
    e = e[e.season.between(2021, 2025)]
    a = pd.read_parquet(act_f)
    played = set(zip(a.season, a.week, a.gsis_id))
    spec = {"v2": (FEATS_V2, False), "v2walk": (FEATS_V2, True), "v3": (FEATS_V3, True), "v3x3": (FEATS_V3, True)}
    ranks = [e.assign(expert="ECR", rank=e.ecr_rank)[["season", "week", "position", "gsis_id", "expert", "rank"]]]
    for v in variants:
        feats, walk = spec[v]
        p = predict(rows, feats, walk, seeds=(0, 1, 2) if v.endswith("x3") else (0,))
        p.to_parquet(os.path.join(out, f"preds-{v}.parquet"))
        g = p[p.played & (p.inj < 3) & (p.walk_on == 0)]
        print(v, "RMSE played (non walk-on)", round(float(np.sqrt(((g.model - g.half) ** 2).mean())), 4), file=sys.stderr)
        p["score"] = p.model * (p.inj < 3) * np.where(p.inj == 2, 0.25, 1.0)  # simple status discount
        ranks.append(prep.to_ranks(p, v))
        p["score"] = p.model * p.p_play  # learned chance of playing
        ranks.append(prep.to_ranks(p, v + "+play"))
    r = pd.concat(ranks, ignore_index=True)
    # Sunday version: everyone ruled inactive drops to the bottom (FantasyPros grades the ranks as of kickoff)
    pl = np.array([(s, w, g) in played for s, w, g in zip(r.season, r.week, r.gsis_id)])
    r2 = r.copy()
    r2["rank"] = r2["rank"] + (~pl) * 1000
    r2["expert"] = r2["expert"] + " (Sun)"
    for name, rr in (("Friday", r), ("Sunday, inactives known", r2)):
        g = fg.grade(rr, a, e)
        print("\n##", name)
        print(fg.summary(g, base="ECR" if name == "Friday" else "ECR (Sun)").to_string(index=False))
        print(g.pivot_table(index="season", columns="expert", values="gap", aggfunc="sum").round(0).to_string())
        g.to_parquet(os.path.join(out, f"grade-{name[:6]}.parquet"))


if __name__ == "__main__":
    main()
