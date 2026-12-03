"""Builds the full feature table (one row per player-season) from the sources."""
from __future__ import annotations

import pandas as pd

from .features import attach_targets, build_rows, player_seasons, prep_weekly, preseason_roster, team_seasons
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
    return attach_targets(rows, ps) if with_targets else rows


def build_table(first: int, last: int, data_from: int | None = None):
    """Feature rows for seasons first..last (stats loaded from data_from = first - 3)."""
    data_from = data_from or first - 3
    weekly, ps, ts = load_history(data_from, last)
    players = nflverse.players()
    rows = pd.concat([season_rows(s, ps, ts, players) for s in range(first, last + 1)], ignore_index=True)
    return rows, weekly, ps, ts
