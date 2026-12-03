"""Sleeper: ADP (the market's view) and live player status. MarketSource.

Sleeper's public API is free and needs no key, but it is meant for personal,
non-commercial projects. We use it to (1) blend our projections with the
market and (2) grade them. Raw Sleeper numbers (ADP, Sleeper's own projections)
are never shown on a public page; only our derived values are.

To swap in a licensed market feed, write a module with the same `adp()`
function (see fantasypros.py for the shape) and point FDL_MARKET at it.
"""
from __future__ import annotations

import json
import urllib.request

from .base import SourceInfo, register

INFO = register(SourceInfo(
    key="sleeper",
    name="Sleeper public API",
    url="https://docs.sleeper.com/",
    provides=("ADP by scoring format", "player ids", "injury status", "league drafts, rosters, scoring"),
    terms=("API docs: 'free to use for non-commercial purposes'; commercial use: contact Sleeper to discuss licensing. "
           "Stay under 1,000 calls a minute; fetch the players list at most once a day. Credit Sleeper for trending data."),
    terms_url="https://docs.sleeper.com/",
    attribution="ADP and league data: Sleeper",
    personal_use="yes",
    public_free_tool="unclear",
    commercial="no",
    show_raw_publicly=False,
    swap_with=("FantasyPros (licensed)", "Underdog / NFFC ADP (licensed)", "our own ADP from connected leagues' drafts"),
))

ADP_KEYS = ("adp_half_ppr", "adp_ppr", "adp_std", "adp_2qb")


def adp(season: int) -> dict[str, dict[str, float]]:
    """{sleeper_id: {"adp_half_ppr": 12.3, ...}} as of right now (Sleeper has no ADP history)."""
    q = "&".join(f"position[]={p}" for p in ("QB", "RB", "WR", "TE", "K", "DEF"))
    url = f"https://api.sleeper.com/projections/nfl/{season}?season_type=regular&{q}"
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "fdl-projections"}), timeout=60) as r:
        rows = json.load(r)
    out: dict[str, dict[str, float]] = {}
    for row in rows:
        st = row.get("stats") or {}
        a = {k: float(st[k]) for k in ADP_KEYS if isinstance(st.get(k), (int, float)) and st[k] < 999}
        if a:
            out[str(row["player_id"])] = a
    return out
