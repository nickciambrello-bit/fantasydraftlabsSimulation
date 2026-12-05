"""Loaders for the FantasyPros-style grading (local research data; nothing here is committed).

ECR comes from DynastyProcess's public archive of FantasyPros consensus pages (db_fpecr.parquet). It is used ONLY as the
yardstick to grade against, never as an input to our rankings.
"""
from __future__ import annotations

import os

import numpy as np
import pandas as pd

from fp_grade import half_ppr

CACHE = os.environ.get("FDL_CACHE", os.path.expanduser("~/.cache/fdl-proj"))
WEEKLY_PAGES = {"weekly-qb": "QB", "weekly-rb": "RB", "weekly-wr": "WR", "weekly-te": "TE"}


def actual(seasons) -> pd.DataFrame:
    out = []
    for s in seasons:
        f = os.path.join(CACHE, f"stats_week_{s}.csv")
        if not os.path.exists(f):
            continue
        d = pd.read_csv(f, low_memory=False)
        d = d[(d.season_type == "REG") & d.position.isin(["QB", "RB", "WR", "TE"])]
        out.append(pd.DataFrame({"season": d.season, "week": d.week, "position": d.position, "gsis_id": d.player_id,
                                 "pts": half_ppr(d)}))
    return pd.concat(out, ignore_index=True)


def scrape_week(games: pd.DataFrame) -> dict:
    """Friday scrape date -> (season, week) whose Sunday games follow it."""
    g = games[games.game_type == "REG"].copy()
    g["gameday"] = pd.to_datetime(g.gameday)
    sun = g[g.weekday == "Sunday"].groupby(["season", "week"]).gameday.min().reset_index()
    return {(d - pd.Timedelta(days=2)).date(): (int(s), int(w)) for s, w, d in zip(sun.season, sun.week, sun.gameday)}


def weekly_ecr(parquet: str, ids_csv: str) -> pd.DataFrame:
    d = pd.read_parquet(parquet)
    d = d[d.page_type.isin(WEEKLY_PAGES)].copy()
    ids = pd.read_csv(ids_csv, dtype=str)
    m = dict(zip(ids.fantasypros_id.dropna(), ids.loc[ids.fantasypros_id.notna(), "gsis_id"]))
    d["gsis_id"] = d["id"].astype(str).map(m)
    games = pd.read_csv(os.path.join(CACHE, "games.csv"))
    sw = scrape_week(games)
    d["sd"] = pd.to_datetime(d.scrape_date).dt.date
    # allow a scrape a day early/late
    def wk(x):
        for k in (0, -1, 1, -2):
            v = sw.get(x + pd.Timedelta(days=k))
            if v:
                return v
        return None
    keys = {x: wk(x) for x in d.sd.unique()}
    d["sw"] = d.sd.map(keys)
    d = d[d.sw.notna() & d.gsis_id.notna()]
    d["season"] = d.sw.map(lambda v: v[0])
    d["week"] = d.sw.map(lambda v: v[1])
    d["position"] = d.page_type.map(WEEKLY_PAGES)
    d = d.sort_values("ecr").drop_duplicates(["season", "week", "position", "gsis_id"])
    d["ecr_rank"] = d.groupby(["season", "week", "position"]).ecr.rank(method="first")
    return d[["season", "week", "position", "gsis_id", "ecr_rank", "ecr"]]


def sleeper_ranks(csv: str, ids_csv: str) -> pd.DataFrame:
    s = pd.read_csv(csv, dtype={"sleeper_id": str})
    ids = pd.read_csv(ids_csv, dtype=str)
    m = dict(zip(ids.sleeper_id.dropna(), ids.loc[ids.sleeper_id.notna(), "gsis_id"]))
    s["gsis_id"] = s.sleeper_id.map(m)
    s = s[s.gsis_id.notna() & s.pos.isin(["QB", "RB", "WR", "TE"])]
    s = s.rename(columns={"pos": "position"})
    s["score"] = s["s_pts_half_ppr"]
    return to_ranks(s, "Sleeper")


def to_ranks(d: pd.DataFrame, name: str, col: str = "score") -> pd.DataFrame:
    d = d.sort_values(col, ascending=False).drop_duplicates(["season", "week", "gsis_id"]).copy()
    d["rank"] = d.groupby(["season", "week", "position"])[col].rank(ascending=False, method="first")
    d["expert"] = name
    return d[["season", "week", "position", "gsis_id", "expert", "rank"]]
