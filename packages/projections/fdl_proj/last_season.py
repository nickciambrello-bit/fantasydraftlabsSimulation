"""Last-season usage and efficiency signals per player (docs/backtests/market-signals.md).

Shown in the app as draft-board flags (packages/engine/src/draft/signals.ts) and used by the research
script research/market-signals/signals.py. Per-route stats need route counts, which aren't free, so
"per team pass attempt" stands in for "per route run".
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .sources import nflverse

TEAM_FIX = {"STL": "LA", "SD": "LAC", "OAK": "LV"}
NUM = ["attempts", "sacks_suffered", "passing_tds", "passing_yards", "passing_interceptions", "passing_air_yards",
       "carries", "rushing_yards", "rushing_tds", "rushing_10", "receptions", "targets", "receiving_yards",
       "receiving_tds", "receiving_first_downs", "receiving_air_yards", "receiving_yards_after_catch",
       "rushing_fumbles_lost", "receiving_fumbles_lost", "sack_fumbles_lost"]


def raw_weekly(season: int) -> pd.DataFrame:
    path = nflverse._fetch(f"{nflverse.BASE}/stats_player/stats_player_week_{season}.csv", f"stats_week_{season}.csv")
    return pd.read_csv(path, low_memory=False)


def last_season_stats(season: int, drop_last_week: bool = True) -> pd.DataFrame:
    """Per-player stats for one regular season, indexed by gsis id. drop_last_week: skip the final week (rested starters)."""
    w = raw_weekly(season)
    w = w[w.season_type == "REG"].copy()
    if drop_last_week and w.week.max() >= (18 if season >= 2021 else 17):
        w = w[w.week < w.week.max()]
    w["team"] = w["team"].replace(TEAM_FIX)
    for c in NUM:
        w[c] = pd.to_numeric(w[c], errors="coerce").fillna(0) if c in w else 0.0
    tm = w[w.position == "QB"].groupby(["team", "week"]).attempts.sum().rename("tm_att")
    tt = w.groupby(["team", "week"]).targets.sum().rename("tm_tgt")
    w = w.join(tm, on=["team", "week"]).join(tt, on=["team", "week"])
    w["pts"] = (w.passing_yards * .04 + w.passing_tds * 4 - w.passing_interceptions * 2 + w.rushing_yards * .1 +
                w.rushing_tds * 6 + w.receptions * .5 + w.receiving_yards * .1 + w.receiving_tds * 6 -
                2 * (w.rushing_fumbles_lost + w.receiving_fumbles_lost + w.sack_fumbles_lost))
    w["rush_pts"] = w.rushing_yards * .1 + w.rushing_tds * 6
    w["rec_pts"] = w.receptions * .5 + w.receiving_yards * .1 + w.receiving_tds * 6
    g = w.groupby("player_id")
    s = g[NUM + ["pts", "rush_pts", "rec_pts", "tm_att", "tm_tgt"]].sum()
    s["g"] = g.week.nunique()
    out = pd.DataFrame(index=s.index)
    out["g_prev"] = s.g
    out["season_weeks"] = w.week.nunique()
    out["ppg_prev"] = s.pts / s.g
    out["rush_ppg"] = s.rush_pts / s.g
    out["rec_ppg"] = s.rec_pts / s.g
    out["pass_td_rate"] = (s.passing_tds / s.attempts).where(s.attempts >= 150)
    out["pts_per_dropback"] = (s.pts / (s.attempts + s.sacks_suffered)).where(s.attempts >= 150)
    out["pass_att_pg"] = (s.attempts / s.g).where(s.attempts >= 150)
    out["pass_adot"] = (s.passing_air_yards / s.attempts).where(s.attempts >= 150)
    out["yds_per_team_att"] = (s.receiving_yards / s.tm_att).where(s.tm_att >= 150)
    out["tgt_per_team_att"] = (s.targets / s.tm_att).where(s.tm_att >= 150)
    out["fd_per_team_att"] = (s.receiving_first_downs / s.tm_att).where(s.tm_att >= 150)
    out["tgt_share"] = (s.targets / s.tm_tgt).where(s.tm_tgt >= 150)
    out["adot"] = (s.receiving_air_yards / s.targets).where(s.targets >= 30)
    out["yac_per_rec"] = (s.receiving_yards_after_catch / s.receptions).where(s.receptions >= 20)
    out["td_pg"] = (s.receiving_tds + s.rushing_tds) / s.g
    out["run10_rate"] = (s.rushing_10 / s.carries).where(s.carries >= 50)
    out.loc[out.g_prev < 4, [c for c in out.columns if c not in ("g_prev", "season_weeks")]] = np.nan
    out.index.name = "gsis_id"
    return out


# Fields shipped in our-projections.json ("last" block), rounded.
SHIPPED = {"g_prev": 0, "season_weeks": 0, "ppg_prev": 2, "pass_td_rate": 4, "td_pg": 3, "tgt_share": 3, "fd_per_team_att": 3,
           "yds_per_team_att": 2, "tgt_per_team_att": 3, "adot": 1}


def shipped_block(row: pd.Series, season: int) -> dict:
    d = {"season": season}
    for k, nd in SHIPPED.items():
        v = row.get(k)
        if v is not None and not (isinstance(v, float) and np.isnan(v)):
            d[k] = round(float(v), nd) if nd else int(v)
    return d
