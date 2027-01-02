"""Inputs for the Weekly Matchup Report (shared layer): raw weekly stats, snaps, red-zone work, expected points,
contact stats, schedule and lines, all keyed by Sleeper player id.

Every number in the report is calculated from these raw stats. Fantasy points are never taken from a source's own
total (Sleeper counts an interception as -1, nflverse as -2), they are always re-scored from the stat components
below with the league's own settings. Component names are Sleeper's scoring keys, so a league's `scoring_settings`
can be applied directly: points = sum(settings[key] * value).

Sources (all free, see docs/weekly-report/data-check.md for the tested update times):
- nflverse weekly player stats, play-by-play, snap counts (PFR), PFR advanced rushing, schedules + lines
- ffverse ffopportunity expected points (ep_weekly)
- Player ids: nflverse weekly rosters (sleeper_id), DynastyProcess id map, and a small hand-checked fix list.
"""
from __future__ import annotations

import datetime as dt
import json
import os

import pandas as pd
import pyarrow.parquet as pq

from .sources.nflverse import BASE, SCHEDULES, _fetch

FFOPP = "https://github.com/ffverse/ffopportunity/releases/download/latest-data"
DP_IDS = "https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv"
ID_FIXES = os.path.join(os.path.dirname(__file__), "..", "data", "sleeper-id-fixes.json")
RENAME = {"STL": "LA", "SD": "LAC", "OAK": "LV"}
POSITIONS = ("QB", "RB", "WR", "TE")

# Sleeper scoring key -> nflverse weekly stat column(s) (summed).
COMPONENTS: dict[str, tuple[str, ...]] = {
    "pass_yd": ("passing_yards",),
    "pass_td": ("passing_tds",),
    "pass_int": ("passing_interceptions",),
    "pass_2pt": ("passing_2pt_conversions",),
    "pass_fd": ("passing_first_downs",),
    "rush_yd": ("rushing_yards",),
    "rush_td": ("rushing_tds",),
    "rush_2pt": ("rushing_2pt_conversions",),
    "rush_fd": ("rushing_first_downs",),
    "rec": ("receptions",),
    "rec_yd": ("receiving_yards",),
    "rec_td": ("receiving_tds",),
    "rec_2pt": ("receiving_2pt_conversions",),
    "rec_fd": ("receiving_first_downs",),
    "fum_lost": ("sack_fumbles_lost", "rushing_fumbles_lost", "receiving_fumbles_lost"),
}
COMP_KEYS = tuple(COMPONENTS)
# Which components belong to the passing / rushing / receiving part of a player's game (for the split ranks).
PART = {"pass_yd": "pass", "pass_td": "pass", "pass_int": "pass", "pass_2pt": "pass", "pass_fd": "pass",
        "rush_yd": "rush", "rush_td": "rush", "rush_2pt": "rush", "rush_fd": "rush",
        "rec": "rec", "rec_yd": "rec", "rec_td": "rec", "rec_2pt": "rec", "rec_fd": "rec", "fum_lost": "fum"}

# Sleeper's default scoring (the presets the shared layer stores). Custom leagues re-score the stored components.
BASE_SCORING = {"pass_yd": 0.04, "pass_td": 4, "pass_int": -1, "pass_2pt": 2, "rush_yd": 0.1, "rush_td": 6,
                "rush_2pt": 2, "rec_yd": 0.1, "rec_td": 6, "rec_2pt": 2, "fum_lost": -2}
PRESETS = {"std": {**BASE_SCORING, "rec": 0}, "half": {**BASE_SCORING, "rec": 0.5}, "ppr": {**BASE_SCORING, "rec": 1}}


def points(comp: dict | pd.DataFrame, scoring: dict, position: str | pd.Series | None = None):
    """Fantasy points from stat components with a league's scoring (Sleeper keys). Works on a dict or a DataFrame.
    Position reception bonuses (bonus_rec_te / _rb / _wr) are added per reception when the position is known.
    Yardage/threshold bonuses are not modelled (they are not linear)."""
    if isinstance(comp, pd.DataFrame):
        tot = sum(comp[k].fillna(0) * float(scoring.get(k, 0) or 0) for k in COMP_KEYS if k in comp.columns)
        if position is not None and "rec" in comp.columns:
            pos = position if isinstance(position, pd.Series) else pd.Series(position, index=comp.index)
            for p in ("TE", "RB", "WR"):
                b = float(scoring.get(f"bonus_rec_{p.lower()}", 0) or 0)
                if b:
                    tot = tot + comp["rec"].fillna(0) * b * (pos == p)
        return tot
    tot = sum(float(comp.get(k, 0) or 0) * float(scoring.get(k, 0) or 0) for k in COMP_KEYS)
    if position in ("TE", "RB", "WR"):
        tot += float(comp.get("rec", 0) or 0) * float(scoring.get(f"bonus_rec_{position.lower()}", 0) or 0)
    return tot


def file_timestamp(path: str) -> str | None:
    """nflverse writes its build time into each parquet file ("nflverse_timestamp"). None when absent."""
    try:
        md = pq.read_metadata(path).metadata or {}
        v = md.get(b"nflverse_timestamp")
        if not v:
            return None
        txt = v.decode().strip()  # e.g. "2027-01-01 09:55:09 EST"
        stamp, _, zone = txt.rpartition(" ")
        off = {"EST": -5, "EDT": -4, "UTC": 0}.get(zone)
        if off is None:
            return txt
        t = dt.datetime.strptime(stamp, "%Y-%m-%d %H:%M:%S").replace(tzinfo=dt.timezone(dt.timedelta(hours=off)))
        return t.astimezone(dt.timezone.utc).isoformat()
    except Exception:
        return None


class Inputs:
    """Downloads (cached) and tidies every input for one season plus last season. `refresh=True` re-downloads."""

    def __init__(self, season: int, refresh: bool = False):
        self.season = season
        self.refresh = refresh
        self.timestamps: dict[str, str | None] = {}
        self.unlinked: dict[str, str] = {}
        self._ids = None

    # ---------- ids ----------
    def sleeper_ids(self) -> dict[str, str]:
        """gsis_id -> Sleeper id. Sources in order of trust: hand-checked fixes, nflverse weekly rosters, DynastyProcess."""
        if self._ids is not None:
            return self._ids
        m: dict[str, str] = {}
        p = _fetch(DP_IDS, "db_playerids.csv", self.refresh)
        dp = pd.read_csv(p, dtype=str, usecols=["gsis_id", "sleeper_id"]).dropna()
        m.update(dict(zip(dp.gsis_id, dp.sleeper_id)))
        for s in (self.season - 1, self.season):
            try:
                p = _fetch(f"{BASE}/weekly_rosters/roster_weekly_{s}.parquet", f"roster_week_{s}.parquet", self.refresh)
                r = pd.read_parquet(p, columns=["gsis_id", "sleeper_id"]).dropna()
                r = r[(r.sleeper_id.astype(str) != "") & (r.gsis_id.astype(str) != "")]
                m.update(dict(zip(r.gsis_id.astype(str), r.sleeper_id.astype(str).str.replace(r"\.0$", "", regex=True))))
            except Exception:
                pass
        if os.path.exists(ID_FIXES):
            with open(ID_FIXES) as f:
                for row in json.load(f)["fixes"]:
                    m[row["gsis_id"]] = row["sleeper_id"]
        self._ids = m
        return m

    # ---------- raw weekly stats ----------
    def stats(self, season: int) -> pd.DataFrame:
        """One row per player-game (regular season, QB/RB/WR/TE): Sleeper id, team, opponent, stat components,
        targets, carries, pass attempts."""
        p = _fetch(f"{BASE}/stats_player/stats_player_week_{season}.parquet", f"stats_week_{season}.parquet", self.refresh)
        self.timestamps[f"stats_player_week_{season}"] = file_timestamp(p)
        d = pd.read_parquet(p)
        d = d[(d.season_type == "REG") & d.position.isin(POSITIONS)].copy()
        out = d[["player_id", "player_display_name", "position", "season", "week", "team", "opponent_team"]].rename(
            columns={"player_id": "gsis_id", "player_display_name": "name", "opponent_team": "opp"})
        for k, cols in COMPONENTS.items():
            out[k] = sum(d[c].fillna(0) if c in d.columns else 0 for c in cols)
        out["targets"] = d["targets"].fillna(0)
        out["carries"] = d["carries"].fillna(0)
        out["attempts"] = d["attempts"].fillna(0)
        out["air_yards"] = d["receiving_air_yards"].fillna(0) if "receiving_air_yards" in d else 0
        out["team"] = out.team.replace(RENAME)
        out["opp"] = out.opp.replace(RENAME)
        ids = self.sleeper_ids()
        out["sleeper_id"] = out.gsis_id.map(ids)
        miss = out[out.sleeper_id.isna()]
        for g, n in zip(miss.gsis_id, miss.name):
            self.unlinked[g] = n
        return out

    # ---------- snaps ----------
    def snaps(self, season: int) -> pd.DataFrame:
        """(season, week, gsis_id, snap_pct) from Pro Football Reference via nflverse."""
        p = _fetch(f"{BASE}/snap_counts/snap_counts_{season}.parquet", f"snaps_{season}.parquet", self.refresh)
        self.timestamps[f"snap_counts_{season}"] = file_timestamp(p)
        d = pd.read_parquet(p, columns=["season", "game_type", "week", "pfr_player_id", "offense_snaps", "offense_pct"])
        d = d[d.game_type == "REG"]
        pl = _fetch(f"{BASE}/players/players.parquet", "players.parquet", self.refresh)
        pfr = pd.read_parquet(pl, columns=["gsis_id", "pfr_id"]).dropna()
        d = d.merge(pfr, left_on="pfr_player_id", right_on="pfr_id")
        d = d.rename(columns={"offense_pct": "snap_pct", "offense_snaps": "snaps"})
        return d[["season", "week", "gsis_id", "snaps", "snap_pct"]].drop_duplicates(["season", "week", "gsis_id"])

    # ---------- red zone from play-by-play ----------
    def redzone(self, season: int) -> pd.DataFrame:
        """Per player-week: targets and carries inside the opponent's 20 and inside the 10 (no 2-point tries)."""
        p = _fetch(f"{BASE}/pbp/play_by_play_{season}.parquet", f"pbp_{season}.parquet", self.refresh)
        self.timestamps[f"play_by_play_{season}"] = file_timestamp(p)
        d = pd.read_parquet(p, columns=["season", "week", "season_type", "posteam", "yardline_100", "rusher_player_id",
                                         "receiver_player_id", "pass_attempt", "rush_attempt", "two_point_attempt"])
        d = d[(d.season_type == "REG") & (d.yardline_100 <= 20) & (d.two_point_attempt != 1)]
        parts = []
        for col, kind in (("receiver_player_id", "tgt"), ("rusher_player_id", "car")):
            flag = "pass_attempt" if kind == "tgt" else "rush_attempt"
            x = d[(d[flag] == 1)].dropna(subset=[col])
            a = x.groupby(["season", "week", col]).size().rename(f"rz_{kind}")
            b = x[x.yardline_100 <= 10].groupby(["season", "week", col]).size().rename(f"i10_{kind}")
            a.index.names = b.index.names = ["season", "week", "gsis_id"]
            parts += [a, b]
        return pd.concat(parts, axis=1).fillna(0).reset_index()

    # ---------- expected points (ffopportunity) ----------
    def expected(self, season: int) -> pd.DataFrame:
        """Expected stat components per player-week from ffopportunity (same Sleeper keys as COMPONENTS), so expected
        points can be re-scored with any league's settings. Missing season -> empty frame."""
        try:
            p = _fetch(f"{FFOPP}/ep_weekly_{season}.parquet", f"ep_weekly_{season}.parquet", self.refresh)
        except Exception:
            return pd.DataFrame(columns=["season", "week", "gsis_id"])
        self.timestamps[f"ep_weekly_{season}"] = dt.datetime.fromtimestamp(os.path.getmtime(p), dt.timezone.utc).isoformat()
        d = pd.read_parquet(p)
        cols = {"pass_yd": "pass_yards_gained_exp", "pass_td": "pass_touchdown_exp", "pass_int": "pass_interception_exp",
                "pass_2pt": "pass_two_point_conv_exp", "pass_fd": "pass_first_down_exp",
                "rush_yd": "rush_yards_gained_exp", "rush_td": "rush_touchdown_exp", "rush_2pt": "rush_two_point_conv_exp",
                "rush_fd": "rush_first_down_exp", "rec": "receptions_exp", "rec_yd": "rec_yards_gained_exp",
                "rec_td": "rec_touchdown_exp", "rec_2pt": "rec_two_point_conv_exp", "rec_fd": "rec_first_down_exp"}
        out = d[["season", "week", "player_id"]].rename(columns={"player_id": "gsis_id"}).copy()
        for k, c in cols.items():
            out[f"x_{k}"] = d[c].fillna(0) if c in d.columns else 0.0
        out["x_fum_lost"] = 0.0  # ffopportunity has no expected fumbles; treated as 0 (actual fumbles still count)
        out["week"] = out.week.astype(int)
        out["season"] = out.season.astype(int)
        return out.groupby(["season", "week", "gsis_id"], as_index=False).sum()

    # ---------- contact (PFR advanced rushing) ----------
    def contact(self, season: int) -> pd.DataFrame:
        """Rushing yards before / after contact per player-week (Pro Football Reference via nflverse)."""
        try:
            p = _fetch(f"{BASE}/pfr_advstats/advstats_week_rush_{season}.parquet", f"adv_rush_{season}.parquet", self.refresh)
        except Exception:
            return pd.DataFrame(columns=["season", "week", "gsis_id", "ybc", "yac"])
        self.timestamps[f"advstats_week_rush_{season}"] = file_timestamp(p)
        d = pd.read_parquet(p)
        d = d[d.game_type == "REG"]
        pl = _fetch(f"{BASE}/players/players.parquet", "players.parquet", self.refresh)
        pfr = pd.read_parquet(pl, columns=["gsis_id", "pfr_id"]).dropna()
        d = d.merge(pfr, left_on="pfr_player_id", right_on="pfr_id")
        d = d.rename(columns={"rushing_yards_before_contact": "ybc", "rushing_yards_after_contact": "yac"})
        return d[["season", "week", "gsis_id", "ybc", "yac"]].fillna(0)

    # ---------- schedule + lines ----------
    def schedule(self) -> pd.DataFrame:
        """Regular-season games: kickoff (ET), teams, scores, spread (home favored > 0) and total."""
        p = _fetch(SCHEDULES, "games.csv", self.refresh)
        self.timestamps["games.csv"] = dt.datetime.fromtimestamp(os.path.getmtime(p), dt.timezone.utc).isoformat()
        g = pd.read_csv(p, low_memory=False)
        g = g[(g.game_type == "REG") & g.season.isin([self.season - 1, self.season])].copy()
        for c in ("home_team", "away_team"):
            g[c] = g[c].replace(RENAME)
        return g[["game_id", "season", "week", "gameday", "weekday", "gametime", "away_team", "home_team", "away_score",
                  "home_score", "spread_line", "total_line"]]


def player_frame(inp: Inputs, season: int) -> pd.DataFrame:
    """Player-games with snaps, red zone, expected components and contact stats merged in."""
    s = inp.stats(season)
    for extra in (inp.snaps(season), inp.redzone(season), inp.expected(season), inp.contact(season)):
        if len(extra):
            extra = extra.copy()
            extra["season"] = extra["season"].astype(int)
            extra["week"] = extra["week"].astype(int)
            s = s.merge(extra, on=["season", "week", "gsis_id"], how="left")
    for c in ("rz_tgt", "rz_car", "i10_tgt", "i10_car", "ybc", "yac"):
        if c not in s:
            s[c] = 0.0
        s[c] = s[c].fillna(0)
    return s
