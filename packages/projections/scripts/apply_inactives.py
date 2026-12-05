"""Game-day inactives for the public weekly rankings.

  python scripts/apply_inactives.py packages/engine/data/our-projections.json [--players PLAYERS.json]

Teams name their inactives about 90 minutes before kickoff, and FantasyPros grades the ranks published at kickoff, so
this runs on Sunday mornings (11:40 AM ET, workflow "Projections"). Anyone whose status is now Out / IR / suspended
gets a 0% chance to play and drops to the bottom of his position; everyone else keeps our numbers. Only the rankings
block changes (week.rankings); the app's weekly projections are left alone (the app reads live injury status itself).

Status comes from Sleeper's public player list (one download; Sleeper asks for at most one a day). It is injury
status only, a fact, not anyone's projections. Sleeper's API is free for non-commercial use.
Worth ~4-5% of FantasyPros' accuracy score in our backtest (docs/backtests/fantasypros-accuracy.md).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import urllib.request

PLAYERS_URL = "https://api.sleeper.app/v1/players/nfl"
OUT = {"Out", "IR", "PUP", "Sus", "Suspended", "NFI", "COV"}


def load_status(path: str | None) -> dict[str, str]:
    """gsis_id -> Sleeper injury status, for players who have one."""
    if path:
        players = json.load(open(path))
    else:
        req = urllib.request.Request(PLAYERS_URL, headers={"User-Agent": "fdl-projections"})
        with urllib.request.urlopen(req, timeout=120) as r:
            players = json.load(r)
    out = {}
    for p in players.values():
        g, s = (p.get("gsis_id") or "").strip(), p.get("injury_status")
        if g and s:
            out[g] = s
    return out


def apply(doc: dict, status: dict[str, str], now: str) -> int:
    """Marks ruled-out players in doc['week']['rankings'] and re-sorts each position. Returns how many changed."""
    r = (doc.get("week") or {}).get("rankings")
    if not r:
        return 0
    changed = 0
    for pos in ("QB", "RB", "WR", "TE"):
        rows = r.get(pos) or []
        for p in rows:
            if status.get(p.get("gsis_id")) in OUT and p.get("xpts", 0) > 0:
                p["play"], p["xpts"], p["injury"] = 0.0, 0.0, "Out"
                changed += 1
        rows.sort(key=lambda p: -p.get("xpts", 0))
    r["inactives_checked_at"] = now
    return changed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file")
    ap.add_argument("--players", help="a saved copy of Sleeper's player list (tests); default downloads it")
    a = ap.parse_args()
    doc = json.load(open(a.file))
    n = apply(doc, load_status(a.players), dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"))
    json.dump(doc, open(a.file, "w"), separators=(",", ":"))
    print(f"{n} ranked players now ruled out", file=sys.stderr)


if __name__ == "__main__":
    main()
