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
from fdl_proj.sources import nflverse  # noqa: E402
from fdl_proj.sources.nflverse import BASE, _fetch  # noqa: E402

RENAME = {"STL": "LA", "SD": "LAC", "OAK": "LV"}
K = 4.0  # games of prior (last season, then league average) mixed into season-to-date team numbers


def team_games(season: int) -> pd.DataFrame:
    """One row per offense-game from play-by-play: plays, dropbacks, rushes, neutral pass rate, pass rate over expected
    (nflverse pass_oe), neutral seconds per play, points scored."""
    p = _fetch(f"{BASE}/pbp/play_by_play_{season}.parquet", f"pbp_{season}.parquet")
    cols = ["game_id", "season", "week", "season_type", "posteam", "defteam", "qb_dropback", "rush_attempt", "pass_oe",
            "two_point_attempt", "game_seconds_remaining", "score_differential", "qtr", "play_id", "posteam_score_post",
            "wp"]
    d = pd.read_parquet(p, columns=cols)
    d = d[(d.season_type == "REG") & d.posteam.notna()].sort_values(["game_id", "play_id"])
    # seconds until the next snap (any team) -> pace of this offense's plays
    d["next_sec"] = d.groupby("game_id")["game_seconds_remaining"].shift(-1)
    d["sec"] = (d["game_seconds_remaining"] - d["next_sec"]).clip(0, 60)
    play = ((d.qb_dropback == 1) | (d.rush_attempt == 1)) & (d.two_point_attempt != 1)
    d = d[play].copy()
    d["neutral"] = d.qtr.le(3) & d.score_differential.abs().le(7) & d.wp.between(0.2, 0.8)
    g = d.groupby(["season", "week", "posteam", "defteam"])
    out = g.agg(plays=("qb_dropback", "size"), dropbacks=("qb_dropback", "sum"), rushes=("rush_attempt", "sum"),
                pts=("posteam_score_post", "max")).reset_index()
    n = d[d.neutral].groupby(["season", "week", "posteam"]).agg(n_plays=("qb_dropback", "size"), n_db=("qb_dropback", "sum"),
                                                                 n_sec=("sec", "mean"), proe=("pass_oe", "mean")).reset_index()
    out = out.merge(n, on=["season", "week", "posteam"], how="left")
    out = out.rename(columns={"posteam": "team", "defteam": "opp"})
    out["team"] = out["team"].replace(RENAME)
    out["opp"] = out["opp"].replace(RENAME)
    return out


TEAM_STATS = {"plays": "plays", "db_rate": None, "n_db_rate": None, "n_sec": "n_sec", "proe": "proe", "pts": "pts"}


def _to_date(tg: pd.DataFrame, key: str, cols: list[str], prefix: str) -> pd.DataFrame:
    """Season-to-date mean of `cols` for each `key` team BEFORE each week, shrunk K games toward last season's full-season
    mean for that team (or the league mean when there is none). Rows for every week 1-19 so unplayed weeks work too."""
    out = []
    seasons = sorted(tg.season.unique())
    full = tg.groupby(["season", key])[cols].mean()
    lg = tg.groupby("season")[cols].mean()
    for s in seasons:
        t = tg[tg.season == s]
        prev = full.loc[s - 1] if (s - 1) in full.index.get_level_values(0) else None
        lgp = lg.loc[s - 1] if (s - 1) in lg.index else lg.loc[s]
        for team in t[key].unique():
            g = t[t[key] == team].sort_values("week")
            prior = prev.loc[team] if prev is not None and team in prev.index else lgp
            prior = prior.fillna(lgp)
            for w in range(1, 20):
                h = g[g.week < w]
                n = len(h)
                m = h[cols].mean() if n else pd.Series(0.0, index=cols)
                v = (K * prior + n * m.fillna(prior)) / (K + n)
                out.append({"season": s, "week": w, key: team, **{prefix + c: v[c] for c in cols}})
    return pd.DataFrame(out)


def team_context(seasons) -> tuple[pd.DataFrame, pd.DataFrame]:
    tg = pd.concat([team_games(s) for s in seasons], ignore_index=True)
    tg["db_rate"] = tg.dropbacks / tg.plays
    tg["n_db_rate"] = tg.n_db / tg.n_plays
    cols = ["plays", "db_rate", "n_db_rate", "n_sec", "proe", "pts"]
    off = _to_date(tg, "team", cols, "tm_")
    dfn = _to_date(tg, "opp", ["plays", "db_rate", "pts"], "oppd_")  # what this defense allows
    return off, dfn


def team_fp_shares(wp: pd.DataFrame) -> pd.DataFrame:
    """Player's share of his team's half-PPR points, season to date BEFORE each week (games he played)."""
    t = wp.groupby(["season", "week", "team"])["half"].sum().rename("tm_half").reset_index()
    d = wp.merge(t, on=["season", "week", "team"])
    d = d.sort_values(["season", "gsis_id", "week"])
    g = d.groupby(["season", "gsis_id"])
    d["c_half"] = g["half"].cumsum() - d["half"]
    d["c_tm"] = g["tm_half"].cumsum() - d["tm_half"]
    d["fp_share"] = d["c_half"] / d["c_tm"].replace(0, np.nan)
    return d[["season", "week", "gsis_id", "fp_share"]]


TD_FEATS = ["tm_plays", "tm_db_rate", "tm_n_db_rate", "tm_n_sec", "tm_proe", "tm_pts", "oppd_plays", "oppd_db_rate",
            "oppd_pts", "x_plays", "x_db", "x_rush", "x_tgt", "x_car", "x_att", "fp_share", "x_fp"]


def add_topdown(rows: pd.DataFrame, off: pd.DataFrame, dfn: pd.DataFrame, shares: pd.DataFrame, coef: dict) -> pd.DataFrame:
    r = rows.merge(off, on=["season", "week", "team"], how="left").merge(dfn, on=["season", "week", "opp"], how="left")
    # expected plays: own pace and what the defense allows, around the league mean; Vegas total says more plays/points
    lgp = r.groupby("season")["tm_plays"].transform("mean")
    r["x_plays"] = lgp + (r.tm_plays - lgp) + (r.oppd_plays - lgp) + coef["plays_per_pt"] * r.implied_rel
    # pass rate: team's own tendency, the defense's, and game script (underdogs pass more; spread>0 = favored)
    lgr = r.groupby("season")["tm_db_rate"].transform("mean")
    r["x_db_rate"] = (lgr + (r.tm_db_rate - lgr) + (r.oppd_db_rate - lgr) + coef["db_per_spread"] * r.spread).clip(0.35, 0.8)
    r["x_db"] = r.x_plays * r.x_db_rate
    r["x_rush"] = r.x_plays - r.x_db
    # player shares x team volume (last 3 games' shares; targets ~ 0.87 of dropbacks)
    r["x_tgt"] = r.l3_tgt_sh * r.x_db * 0.87
    r["x_car"] = r.l3_car_sh * r.x_rush
    r["x_att"] = np.where(r.position == "QB", r.l3_att.fillna(0) / r.tm_db_rate.replace(0, np.nan) / r.tm_plays * r.x_db, np.nan)
    r = r.merge(shares, on=["season", "week", "gsis_id"], how="left")
    # team fantasy points ~ implied points (fitted below), times his share
    r["x_fp"] = r.fp_share * (coef["fp_a"] + coef["fp_b"] * r.implied)
    return r


def fit_coefs(off: pd.DataFrame, dfn: pd.DataFrame, rows: pd.DataFrame, wp: pd.DataFrame, tg_seasons) -> dict:
    """Tiny linear fits on seasons before the graded ones (2018-2020 only): plays per implied point, dropback rate per
    point of spread, team half-PPR points per implied point."""
    tg = pd.concat([team_games(s) for s in tg_seasons], ignore_index=True)
    v = rows[["season", "week", "team", "implied", "implied_rel", "spread"]].drop_duplicates(["season", "week", "team"])
    t = tg.merge(v, on=["season", "week", "team"])
    t = t.merge(off, on=["season", "week", "team"]).merge(dfn, on=["season", "week", "opp"])
    lgp = t.groupby("season").tm_plays.transform("mean")
    y = t.plays - (t.tm_plays + t.oppd_plays - lgp)
    plays_per_pt = float(np.polyfit(t.implied_rel, y, 1)[0])
    lgr = t.groupby("season").tm_db_rate.transform("mean")
    y2 = t.dropbacks / t.plays - (t.tm_db_rate + t.oppd_db_rate - lgr)
    db_per_spread = float(np.polyfit(t.spread, y2, 1)[0])
    th = wp[wp.season.isin(tg_seasons)].groupby(["season", "week", "team"])["half"].sum().rename("th").reset_index()
    th = th.merge(v, on=["season", "week", "team"])
    fp_b, fp_a = np.polyfit(th.implied, th.th, 1)
    return {"plays_per_pt": plays_per_pt, "db_per_spread": db_per_spread, "fp_a": float(fp_a), "fp_b": float(fp_b)}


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
