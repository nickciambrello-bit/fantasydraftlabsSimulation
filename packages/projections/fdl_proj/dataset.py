"""Builds the full feature table (one row per player-season) from the sources."""
from __future__ import annotations

import pandas as pd

from .features import attach_targets, build_rows, player_seasons, prep_weekly, preseason_roster, team_seasons
from .last_season import last_season_stats
from .model import SIGNAL_FEATS
from .sources import nflverse


def load_history(first: int, last: int):
    weekly = prep_weekly(pd.concat([nflverse.weekly_stats(s) for s in range(first, last + 1)], ignore_index=True))
    ps = player_seasons(weekly)
    ts = team_seasons(weekly, nflverse.schedules())
    return weekly, ps, ts


def season_rows(season: int, ps, ts, players=None, as_of: str | None = None, with_targets: bool = True,
                roster_df: pd.DataFrame | None = None) -> pd.DataFrame:
    roster = preseason_roster(roster_df if roster_df is not None else nflverse.weekly_rosters(season))
    depth = nflverse.depth_chart(season, as_of=as_of or f"{season}-09-01")
    rows = build_rows(season, roster, depth, ps, ts, players)
    rows = attach_last_season(rows, season)
    return attach_targets(rows, ps) if with_targets else rows


def attach_last_season(rows: pd.DataFrame, season: int) -> pd.DataFrame:
    """Last season's usage/efficiency signals (fdl_proj/last_season.py) as ls_* features; missing = NaN."""
    try:
        ls = last_season_stats(season - 1)[[c[3:] for c in SIGNAL_FEATS]].add_prefix("ls_")
    except Exception:
        ls = pd.DataFrame(columns=SIGNAL_FEATS)
    return rows.merge(ls, left_on="gsis_id", right_index=True, how="left")


def build_table(first: int, last: int, data_from: int | None = None):
    """Feature rows for seasons first..last (stats loaded from data_from = first - 3)."""
    data_from = data_from or first - 3
    weekly, ps, ts = load_history(data_from, last)
    players = nflverse.players()
    rows = pd.concat([season_rows(s, ps, ts, players) for s in range(first, last + 1)], ignore_index=True)
    return rows, weekly, ps, ts
