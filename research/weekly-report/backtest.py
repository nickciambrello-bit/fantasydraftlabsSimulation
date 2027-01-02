"""Backtest for the Weekly Matchup Report's defense-vs-position ranks (step 2).

For every report week W (week 5 on, so each defense has 4+ games), ranks are rebuilt from games BEFORE W only,
exactly as the report builds them. Then, for the 5 best and 5 worst matchups among teams playing that week:

  A. vs normal output: the offense's actual points at the position in week W minus its own average before W
     (shrunk toward the league average, the same "normal output" the adjustment uses).
  B. vs Sleeper's projection (2025-2026 only): the actual points of the offense's players at that position who
     played, minus Sleeper's projection for the same players. Sleeper's projection already includes the matchup,
     so a gap near 0 here is expected and is why matchup notes must never be added on top of a projection.

    FDL_CACHE=/tmp/fdlcache python research/weekly-report/backtest.py --seasons 2022-2026 --out docs/backtests/weekly-report-matchups.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "packages", "projections"))
from fdl_proj import report as R  # noqa: E402
from fdl_proj.report_data import COMP_KEYS, PRESETS, Inputs, points  # noqa: E402

POS = ("QB", "RB", "WR", "TE")
SC = "half"


def sleeper_proj(season: int, week: int, cache: str) -> dict[str, float]:
    path = os.path.join(cache, f"sleeper_proj_{season}_{week}.json")
    if not os.path.exists(path):
        url = f"https://api.sleeper.app/v1/projections/nfl/regular/{season}/{week}"
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "fdl-backtest"}), timeout=60) as r:
            open(path, "wb").write(r.read())
    d = json.load(open(path))
    return {k: float(v.get("pts_half_ppr") or 0) for k, v in d.items() if isinstance(v, dict)}


def run(season: int, with_sleeper: bool, cache: str) -> pd.DataFrame:
    inp = Inputs(season)
    pf = inp.stats(season)
    pf_last = inp.stats(season - 1)
    sched = inp.schedule()
    og = R.offense_games(pf)
    og_last = R.offense_games(pf_last)
    w_half = np.array([float(PRESETS[SC].get(k, 0)) for k in COMP_KEYS])
    og["pts"] = og[list(COMP_KEYS)].to_numpy() @ w_half
    teams = sorted(set(sched[sched.season == season].home_team))
    pf["pts"] = points(pf, PRESETS[SC], pf.position)
    rows = []
    last_week = int(pf.week.max())
    for W in range(5, last_week + 1):
        ranks = [r for r in R.defense_ranks(og, og_last, season, W, teams) if r["scoring"] == SC and r["split"] in POS]
        before = og[(og.season == season) & (og.week < W)]
        lg = before.groupby("split").pts.mean()
        tot = before.groupby(["team", "split"]).pts.agg(["sum", "count"])
        now = og[(og.season == season) & (og.week == W)]
        raw = before.groupby(["opp", "split"]).pts.mean()  # unadjusted points allowed (for comparison)
        proj = sleeper_proj(season, W, cache) if with_sleeper else None
        for pos in POS:
            rk = {r["defense"]: r for r in ranks if r["split"] == pos}
            g = now[now.split == pos]
            playing = [d for d in g.opp if d in rk]
            order = sorted(playing, key=lambda d: rk[d]["rank"])
            naive = sorted(playing, key=lambda d: -raw.get((d, pos), 0))
            l5 = sorted(playing, key=lambda d: (rk[d]["rank_last5"] or 99))
            for _, x in g.iterrows():
                d, o = x.opp, x.team
                s, n = tot.loc[(o, pos)] if (o, pos) in tot.index else (0.0, 0)
                base = (s + R.K_OFFENSE * lg.get(pos, 0)) / (n + R.K_OFFENSE)
                row = {"season": season, "week": W, "pos": pos, "defense": d, "offense": o, "actual": x.pts,
                       "vs_normal": x.pts - base,
                       "bucket": "top5" if d in order[:5] else "bottom5" if d in order[-5:] else "middle",
                       "bucket_naive": "top5" if d in naive[:5] else "bottom5" if d in naive[-5:] else "middle",
                       "bucket_last5": "top5" if d in l5[:5] else "bottom5" if d in l5[-5:] else "middle"}
                if proj is not None:
                    pl = pf[(pf.week == W) & (pf.team == o) & (pf.position == pos) & pf.sleeper_id.notna()]
                    row["vs_sleeper"] = float(pl.pts.sum() - sum(proj.get(sid, 0.0) for sid in pl.sleeper_id))
                rows.append(row)
    return pd.DataFrame(rows)


def summarize(df: pd.DataFrame) -> dict:
    out = {}
    for pos in POS + ("ALL",):
        d = df if pos == "ALL" else df[df.pos == pos]
        res = {}
        for col, bcol in (("vs_normal", "bucket"), ("vs_normal", "bucket_naive"), ("vs_normal", "bucket_last5"),
                          ("vs_sleeper", "bucket")):
            if col not in d or d[col].isna().all():
                continue
            x = d.dropna(subset=[col])
            t, b, m = x[x[bcol] == "top5"][col], x[x[bcol] == "bottom5"][col], x[x[bcol] == "middle"][col]
            by_season = x.groupby("season").apply(lambda s: s[s[bcol] == "top5"][col].mean() - s[s[bcol] == "bottom5"][col].mean(),
                                                  include_groups=False)
            res[f"{col}|{bcol}"] = {"top5_mean": round(t.mean(), 2), "bottom5_mean": round(b.mean(), 2), "middle_mean": round(m.mean(), 2),
                                    "gap": round(t.mean() - b.mean(), 2), "top5_above_pct": round(100 * (t > 0).mean(), 1),
                                    "bottom5_below_pct": round(100 * (b < 0).mean(), 1), "n_top5": int(len(t)),
                                    "n_bottom5": int(len(b)), "gap_by_season": {int(k): round(v, 2) for k, v in by_season.items()},
                                    "seasons_right_way": int((by_season > 0).sum()), "seasons": int(len(by_season))}
        out[pos] = res
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", default="2022-2026")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    lo, _, hi = a.seasons.partition("-")
    cache = os.environ.get("FDL_CACHE", "/tmp/fdlcache")
    frames = [run(s, s >= 2025, cache) for s in range(int(lo), int(hi or lo) + 1)]
    df = pd.concat(frames, ignore_index=True)
    summary = summarize(df)
    json.dump(summary, open(a.out, "w"), indent=1)
    for pos, res in summary.items():
        for k, v in res.items():
            print(pos, k, {kk: v[kk] for kk in ("top5_mean", "middle_mean", "bottom5_mean", "gap", "top5_above_pct", "bottom5_below_pct", "n_top5", "seasons_right_way", "seasons")})
