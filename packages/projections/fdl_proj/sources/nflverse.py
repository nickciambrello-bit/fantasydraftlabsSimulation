"""nflverse: weekly stats, weekly rosters, depth charts and schedules (free).

This is the StatsSource, RosterSource and ScheduleSource. To swap in a licensed
feed (Sportradar, Stats Perform, FTN, SportsDataIO...), write a module with the
same four functions returning the same columns; nothing in the model changes.

Files are downloaded once into a cache folder (FDL_CACHE, default ~/.cache/fdl-proj).
"""
from __future__ import annotations

import os
import urllib.request

import pandas as pd

from .base import SourceInfo, register

INFO = register(SourceInfo(
    key="nflverse",
    name="nflverse (nflverse-data releases, nfldata schedules)",
    url="https://github.com/nflverse/nflverse-data",
    provides=("weekly player stats", "weekly rosters + player ids (incl. Sleeper ids)", "depth charts", "injury reports", "snap counts (from Pro Football Reference)",
              "schedules, Vegas lines, head coaches"),
    terms=("Open data and MIT-licensed code, free to use; credit nflverse. nflverse notes that the NFL data it serves "
           "'belong to their respective owners, and are governed by their terms of use', so reselling raw data is a grey area."),
    terms_url="https://github.com/nflverse/nflverse-data",
    attribution="Data: nflverse (nflverse.com)",
    personal_use="yes",
    public_free_tool="yes",
    commercial="unclear",
    show_raw_publicly=False,
    swap_with=("Sportradar", "SportsDataIO", "Stats Perform", "FTN Data"),
))

BASE = "https://github.com/nflverse/nflverse-data/releases/download"
SCHEDULES = "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv"
CACHE = os.environ.get("FDL_CACHE", os.path.expanduser("~/.cache/fdl-proj"))

STAT_COLS = [
    "player_id", "player_display_name", "position", "season", "week", "season_type", "team", "opponent_team",
    "completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions", "sack_fumbles_lost",
    "passing_2pt_conversions", "carries", "rushing_yards", "rushing_tds", "rushing_fumbles_lost",
    "rushing_2pt_conversions", "receptions", "targets", "receiving_yards", "receiving_tds",
    "receiving_fumbles_lost", "receiving_2pt_conversions", "special_teams_tds",
    "air_yards_share", "wopr",  # weekly model v3 (quality of targets)
]


def _fetch(url: str, name: str, refresh: bool = False) -> str:
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, name)
    if refresh or not os.path.exists(path):
        req = urllib.request.Request(url, headers={"User-Agent": "fdl-projections"})
        with urllib.request.urlopen(req, timeout=120) as r, open(path + ".tmp", "wb") as f:
            f.write(r.read())
        os.replace(path + ".tmp", path)
    return path


def weekly_stats(season: int, refresh: bool = False) -> pd.DataFrame:
    """One row per player-week (regular season), offensive stat columns only."""
    p = _fetch(f"{BASE}/stats_player/stats_player_week_{season}.csv", f"stats_week_{season}.csv", refresh)
    d = pd.read_csv(p, low_memory=False, usecols=lambda c: c in STAT_COLS)
    d = d[d["season_type"] == "REG"].rename(columns={"player_id": "gsis_id", "player_display_name": "name"})
    return d.fillna({c: 0 for c in STAT_COLS if c not in ("player_id", "player_display_name", "position", "season_type", "team", "opponent_team")})


def weekly_rosters(season: int, refresh: bool = False) -> pd.DataFrame:
    p = _fetch(f"{BASE}/weekly_rosters/roster_weekly_{season}.csv", f"roster_week_{season}.csv", refresh)
    cols = ["season", "team", "position", "status", "full_name", "birth_date", "gsis_id", "sleeper_id", "years_exp",
            "week", "game_type", "rookie_year", "entry_year", "draft_number"]
    d = pd.read_csv(p, low_memory=False, usecols=lambda c: c in cols)
    return d[d["game_type"] == "REG"]


def depth_chart(season: int, as_of: str | None = None, refresh: bool = False) -> pd.DataFrame:
    """Offensive depth chart as (team, gsis_id, position, depth_rank), 1 = starter.

    Up to 2024 nflverse publishes one chart per week (we take week 1). From 2025
    it publishes dated snapshots, so we take the last one on or before `as_of`
    (a YYYY-MM-DD draft date), which is what a drafter could really have seen.
    """
    p = _fetch(f"{BASE}/depth_charts/depth_charts_{season}.csv", f"depth_{season}.csv", refresh)
    d = pd.read_csv(p, low_memory=False)
    if "dt" in d.columns:
        d = d[d["pos_abb"].isin(["QB", "RB", "WR", "TE"])]
        if as_of:
            d = d[d["dt"].str[:10] <= as_of]
        if d.empty:
            return pd.DataFrame(columns=["team", "gsis_id", "position", "depth_rank"])
        d = d[d["dt"] == d["dt"].max()]
        d = d.sort_values(["team", "pos_abb", "pos_rank"]).drop_duplicates(["team", "gsis_id"])
        d = d.rename(columns={"pos_abb": "position"})
    else:
        d = d[(d["week"] == d["week"].min()) & (d["formation"] == "Offense") & d["position"].isin(["QB", "RB", "WR", "TE"])]
        d = d.rename(columns={"club_code": "team"}).sort_values(["team", "position", "depth_team", "depth_position"])
        d = d.drop_duplicates(["team", "gsis_id"])
    d = d.copy()
    d["depth_rank"] = d.groupby(["team", "position"]).cumcount() + 1
    return d[["team", "gsis_id", "position", "depth_rank"]]


def players(refresh: bool = False) -> pd.DataFrame:
    p = _fetch(f"{BASE}/players/players.csv", "players.csv", refresh)
    cols = ["gsis_id", "display_name", "birth_date", "position", "rookie_season", "draft_year", "draft_pick", "draft_round"]
    return pd.read_csv(p, low_memory=False, usecols=lambda c: c in cols)


def schedules(refresh: bool = False) -> pd.DataFrame:
    p = _fetch(SCHEDULES, "games.csv", refresh)
    d = pd.read_csv(p, low_memory=False)
    return d[d["game_type"] == "REG"]


def injuries(season: int, refresh: bool = False) -> pd.DataFrame:
    """Official injury reports (game status + practice status), regular season."""
    p = _fetch(f"{BASE}/injuries/injuries_{season}.csv", f"injuries_{season}.csv", refresh)
    d = pd.read_csv(p, low_memory=False)
    return d[d["game_type"] == "REG"]


def season_roster(season: int, refresh: bool = False) -> pd.DataFrame:
    """Latest roster for a season (updated daily by nflverse, available before week 1). Same columns as weekly_rosters."""
    p = _fetch(f"{BASE}/rosters/roster_{season}.csv", f"roster_{season}.csv", refresh)
    cols = ["season", "team", "position", "status", "full_name", "birth_date", "gsis_id", "sleeper_id", "years_exp",
            "week", "game_type", "rookie_year", "entry_year", "draft_number"]
    d = pd.read_csv(p, low_memory=False, usecols=lambda c: c in cols)
    d["week"] = 0  # one row per player: treat as the preseason roster
    return d


def snap_counts(season: int, refresh: bool = False) -> pd.DataFrame:
    """Offensive snap share per player-week (regular season), keyed by gsis_id. nflverse takes these from Pro Football Reference."""
    p = _fetch(f"{BASE}/snap_counts/snap_counts_{season}.csv", f"snaps_{season}.csv", refresh)
    d = pd.read_csv(p, low_memory=False, usecols=["season", "game_type", "week", "pfr_player_id", "offense_pct"])
    d = d[d["game_type"] == "REG"]
    pfr = pd.read_csv(_fetch(f"{BASE}/players/players.csv", "players.csv"), low_memory=False, usecols=["gsis_id", "pfr_id"]).dropna()
    d = d.merge(pfr, left_on="pfr_player_id", right_on="pfr_id")
    return d[["season", "week", "gsis_id", "offense_pct"]].drop_duplicates(["season", "week", "gsis_id"])


def redzone(season: int, refresh: bool = False) -> pd.DataFrame:
    """Red-zone opportunities per player-week from nflverse play-by-play (regular season): targets and carries inside the
    opponent's 20, carries inside the 5, plus the team's totals. Reads only the columns needed."""
    p = _fetch(f"{BASE}/pbp/play_by_play_{season}.parquet", f"pbp_{season}.parquet", refresh)
    d = pd.read_parquet(p, columns=["season", "week", "season_type", "posteam", "yardline_100", "rusher_player_id",
                                     "receiver_player_id", "pass_attempt", "rush_attempt", "two_point_attempt"])
    d = d[(d["season_type"] == "REG") & (d["yardline_100"] <= 20) & (d["two_point_attempt"] != 1)]
    rec = d[d["pass_attempt"] == 1].dropna(subset=["receiver_player_id"])
    rus = d[d["rush_attempt"] == 1].dropna(subset=["rusher_player_id"])
    t = rec.groupby(["season", "week", "posteam", "receiver_player_id"]).size().rename("rz_tgt")
    c = rus.groupby(["season", "week", "posteam", "rusher_player_id"]).size().rename("rz_car")
    g = rus[rus["yardline_100"] <= 5].groupby(["season", "week", "posteam", "rusher_player_id"]).size().rename("gl_car")
    t.index.names = c.index.names = g.index.names = ["season", "week", "team", "gsis_id"]
    out = pd.concat([t, c, g], axis=1).fillna(0).reset_index()
    tm = d.groupby(["season", "week", "posteam"]).agg(tm_rz_tgt=("pass_attempt", "sum"), tm_rz_car=("rush_attempt", "sum"))
    tm.index.names = ["season", "week", "team"]
    return out.merge(tm.reset_index(), on=["season", "week", "team"], how="left")
