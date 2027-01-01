"""Team-first ("top-down") weekly features, the way Pat Thorman (Establish the Run) describes building projections:
league trends -> team volume (plays, pace, pass rate) -> player share of that volume, adjusted for Vegas team totals.
Backtest: docs/backtests/top-down-rankings.md (research/fp-accuracy/topdown.py).

Everything is known before kickoff: team numbers are season to date BEFORE the week (shrunk toward last season's
team number and the league average), the opponent's numbers likewise, plus this week's Vegas total and spread.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .sources.nflverse import BASE, _fetch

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
    """Player's share of his team's half-PPR points in the games he played, season to date BEFORE each week 1-19
    (carried forward through weeks he sat out, so an unplayed week gets the same number as a played one)."""
    t = wp.groupby(["season", "week", "team"])["half"].sum().rename("tm_half").reset_index()
    d = wp.merge(t, on=["season", "week", "team"]).sort_values(["season", "gsis_id", "week"])
    g = d.groupby(["season", "gsis_id"])
    d["c_half"] = g["half"].cumsum()
    d["c_tm"] = g["tm_half"].cumsum()
    d["share_after"] = d["c_half"] / d["c_tm"].replace(0, np.nan)
    out = []
    for (s, gid), h in d.groupby(["season", "gsis_id"]):
        wk = h["week"].to_numpy(); sh = h["share_after"].to_numpy()
        idx = np.searchsorted(wk, np.arange(1, 20), side="left") - 1  # last game strictly before week w
        out.append(pd.DataFrame({"season": s, "week": np.arange(1, 20), "gsis_id": gid,
                                 "fp_share": np.where(idx >= 0, sh[np.clip(idx, 0, None)], np.nan)}))
    return pd.concat(out, ignore_index=True)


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
