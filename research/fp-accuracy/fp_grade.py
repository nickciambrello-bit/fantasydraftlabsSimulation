"""Grade weekly positional rankings the way FantasyPros grades its in-season accuracy contest.

Their method (support.fantasypros.com/hc/en-us/articles/44470556043547), as far as it can be copied without the field:
  * half-PPR; QB/RB/WR/TE count toward Overall
  * player pool per position-week = top N by consensus (ECR) + top N by actual points (QB 20, RB 40, WR 50, TE 15)
  * each rank slot is worth the historical average points of the player who finishes at that slot
  * "accuracy gap" = |slot points of the expert's rank - player's actual points|, summed; lower is better
  * a pool player the expert left unranked: last rank + 1 if he came in through ECR, else worse of ECR + 1 / last rank + 1
Not copied: the out-of-pool penalty and z-scores, which need every other expert's ranks. So this reports raw gaps and
head-to-head weeks versus ECR (ECR graded as if it were an expert, which is how FantasyPros shows it on its leaderboard).

Library use: grade(ranks, actual, ecr) -> DataFrame of gap per (expert, season, week, position).
  ranks  columns season, week, position, gsis_id, expert, rank   (positional rank, 1 = best; any length list)
  actual columns season, week, position, gsis_id, pts            (every player who played; half-PPR)
  ecr    columns season, week, position, gsis_id, ecr_rank
"""
from __future__ import annotations

import numpy as np
import pandas as pd

POOL = {"QB": 20, "RB": 40, "WR": 50, "TE": 15}
LIST_LEN = {"QB": 32, "RB": 64, "WR": 90, "TE": 36}  # how deep an entry ranks (their minimum is 20/50/60/15)


def half_ppr(stats: pd.DataFrame) -> pd.Series:
    """nflverse weekly stats -> half-PPR (same rules FantasyPros uses for QB/RB/WR/TE)."""
    return (stats["fantasy_points"] + stats["fantasy_points_ppr"]) / 2


def slot_points(actual: pd.DataFrame, depth: int = 200) -> dict:
    """Average points of the k-th best finisher at each position, over every week given."""
    out = {}
    for p, a in actual.groupby("position"):
        m = []
        for _, w in a.groupby(["season", "week"]):
            v = np.sort(w["pts"].values)[::-1][:depth]
            m.append(np.pad(v, (0, depth - len(v)), constant_values=0.0))
        out[p] = np.vstack(m).mean(axis=0)
    return out


def grade(ranks: pd.DataFrame, actual: pd.DataFrame, ecr: pd.DataFrame, slots: dict | None = None) -> pd.DataFrame:
    slots = slots or slot_points(actual)
    res = []
    keys = ecr[["season", "week"]].drop_duplicates()
    for (s, w), _ in keys.groupby(["season", "week"]):
        for p, n in POOL.items():
            a = actual[(actual.season == s) & (actual.week == w) & (actual.position == p)]
            e = ecr[(ecr.season == s) & (ecr.week == w) & (ecr.position == p)].sort_values("ecr_rank")
            if a.empty or e.empty:
                continue
            top_e = set(e.gsis_id.head(n))
            top_a = set(a.nlargest(n, "pts").gsis_id)
            pool = top_e | top_a
            pts = a.set_index("gsis_id")["pts"]
            erank = dict(zip(e.gsis_id, range(1, len(e) + 1)))
            sl = slots[p]
            r_sw = ranks[(ranks.season == s) & (ranks.week == w) & (ranks.position == p)]
            for ex, r in r_sw.groupby("expert"):
                r = r.sort_values("rank").head(LIST_LEN[p])
                mine = dict(zip(r.gsis_id, range(1, len(r) + 1)))
                last = len(r)
                gap = 0.0
                for g in pool:
                    if g in mine:
                        k = mine[g]
                    elif g in top_e:
                        k = last + 1
                    else:
                        k = max(erank.get(g, last) + 1, last + 1)
                    gap += abs(sl[min(k, len(sl)) - 1] - float(pts.get(g, 0.0)))
                res.append((ex, s, w, p, gap, len(pool)))
    return pd.DataFrame(res, columns=["expert", "season", "week", "position", "gap", "pool"])


def summary(g: pd.DataFrame, base: str = "ECR") -> pd.DataFrame:
    """Total gap per expert (QB+RB+WR+TE) and how many position-weeks each beat `base`."""
    piv = g.pivot_table(index=["season", "week", "position"], columns="expert", values="gap")
    rows = []
    for ex in piv.columns:
        d = piv[ex] - piv[base]
        rows.append({"expert": ex, "gap": piv[ex].sum(), "vs_base_pct": 100 * (piv[ex].sum() / piv[base].sum() - 1),
                     "beat_base_share": float((d < 0).mean()), "n": len(d.dropna())})
    return pd.DataFrame(rows).sort_values("gap")


# ---- draft (preseason) rankings: support.fantasypros.com/hc/en-us/articles/115002307688 ----
DRAFT_POOL = {"QB": 25, "RB": 50, "WR": 60, "TE": 20}
DRAFT_LIST = {"QB": 36, "RB": 80, "WR": 100, "TE": 36}
DRAFT_WEIGHT = {"QB": (18, 30), "RB": (72, 96), "WR": (84, 112), "TE": (18, 24)}  # full weight to rank a, 0.5 from rank b


def draft_weight(pos: str, ecr_rank: float) -> float:
    a, b = DRAFT_WEIGHT[pos]
    if ecr_rank != ecr_rank or ecr_rank <= a:
        return 1.0 if ecr_rank == ecr_rank else 0.5
    return max(0.5, 1 - 0.5 * (ecr_rank - a) / (b - a))


def grade_draft(ranks: pd.DataFrame, season_pts: pd.DataFrame, ecr: pd.DataFrame) -> pd.DataFrame:
    """ranks: season, position, gsis_id, expert, rank;  season_pts: season, position, gsis_id, pts (regular-season total);
    ecr: season, position, gsis_id, ecr_rank (positional, preseason). Slot points = 3-season rolling average of the k-th
    finisher (FantasyPros' wording)."""
    res = []
    for s in sorted(ecr.season.unique()):
        for p, n in DRAFT_POOL.items():
            a = season_pts[(season_pts.season == s) & (season_pts.position == p)]
            e = ecr[(ecr.season == s) & (ecr.position == p)].sort_values("ecr_rank")
            if a.empty or e.empty:
                continue
            hist = [np.sort(season_pts[(season_pts.season == y) & (season_pts.position == p)].pts.values)[::-1][:200]
                    for y in (s - 2, s - 1, s)]
            hist = [np.pad(h, (0, 200 - len(h))) for h in hist if len(h)]
            sl = np.mean(hist, axis=0)
            top_e, top_a = set(e.gsis_id.head(n)), set(a.nlargest(n, "pts").gsis_id)
            pool = top_e | top_a
            pts = a.set_index("gsis_id")["pts"]
            erank = dict(zip(e.gsis_id, range(1, len(e) + 1)))
            for ex, r in ranks[(ranks.season == s) & (ranks.position == p)].groupby("expert"):
                r = r.sort_values("rank").head(DRAFT_LIST[p])
                mine = dict(zip(r.gsis_id, range(1, len(r) + 1)))
                last = len(r)
                gap = 0.0
                for g in pool:
                    k = mine.get(g) or (last + 1 if g in top_e else max(erank.get(g, last) + 1, last + 1))
                    gap += draft_weight(p, erank.get(g, np.nan)) * abs(sl[min(k, len(sl)) - 1] - float(pts.get(g, 0.0)))
                res.append((ex, s, 0, p, gap, len(pool)))
    return pd.DataFrame(res, columns=["expert", "season", "week", "position", "gap", "pool"])
