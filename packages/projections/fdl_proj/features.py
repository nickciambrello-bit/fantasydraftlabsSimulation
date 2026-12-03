"""Turns raw weekly stats + rosters into one row per (player, season) with
everything we knew BEFORE that season started (features) and what then
happened (targets, only used for training and grading).

No row ever uses information from its own season except the preseason roster
and depth chart (who is on the team at the start of the season), which a
drafter could see.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

POS = ("QB", "RB", "WR", "TE")
OPP = ("attempts", "carries", "targets")  # opportunity per game
# Efficiency rates: numerator / denominator.
RATES = {
    "pass_yd": ("passing_yards", "attempts"),
    "pass_td": ("passing_tds", "attempts"),
    "pass_int": ("passing_interceptions", "attempts"),
    "rush_yd": ("rushing_yards", "carries"),
    "rush_td": ("rushing_tds", "carries"),
    "catch": ("receptions", "targets"),
    "rec_yd": ("receiving_yards", "targets"),
    "rec_td": ("receiving_tds", "targets"),
    "fum": ("fumbles_lost", "touches"),
}
SUM_COLS = ["completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions", "carries", "rushing_yards",
            "rushing_tds", "receptions", "targets", "receiving_yards", "receiving_tds", "fumbles_lost", "two_pt"]
KEEP_STATUS = ("ACT", "RES", "INA", "PUP", "EXE", "NON", "SUS")


def prep_weekly(stats: pd.DataFrame) -> pd.DataFrame:
    d = stats.copy()
    d["fumbles_lost"] = d["sack_fumbles_lost"] + d["rushing_fumbles_lost"] + d["receiving_fumbles_lost"]
    d["two_pt"] = d["passing_2pt_conversions"] + d["rushing_2pt_conversions"] + d["receiving_2pt_conversions"]
    team = d.groupby(["season", "week", "team"])[["attempts", "carries", "targets"]].sum().add_prefix("tm_").reset_index()
    return d.merge(team, on=["season", "week", "team"], how="left")


def player_seasons(weekly: pd.DataFrame) -> pd.DataFrame:
    """One row per player-season: games, totals, shares of team volume in the games he played."""
    g = weekly.groupby(["gsis_id", "season"])
    agg = g[SUM_COLS + ["tm_attempts", "tm_carries", "tm_targets"]].sum()
    agg["games"] = g.size()
    agg["team"] = g["team"].last()
    agg = agg.reset_index()
    agg["touches"] = agg["carries"] + agg["receptions"]
    for c in OPP:
        agg[c + "_pg"] = agg[c] / agg["games"]
        agg[c + "_sh"] = agg[c] / agg["tm_" + c].replace(0, np.nan)
    return agg


def team_seasons(weekly: pd.DataFrame, schedules: pd.DataFrame) -> pd.DataFrame:
    t = weekly.groupby(["team", "season"]).agg(tm_games=("week", "nunique"), tm_att=("attempts", "sum"),
                                                 tm_car=("carries", "sum"), tm_tgt=("targets", "sum")).reset_index()
    for c in ("att", "car", "tgt"):
        t[f"tm_{c}_pg"] = t[f"tm_{c}"] / t["tm_games"]
    # head coach per team-season (most common in its games)
    h = schedules[["season", "home_team", "home_coach"]].rename(columns={"home_team": "team", "home_coach": "coach"})
    a = schedules[["season", "away_team", "away_coach"]].rename(columns={"away_team": "team", "away_coach": "coach"})
    co = pd.concat([h, a]).groupby(["team", "season"])["coach"].agg(lambda s: s.mode().iat[0]).reset_index()
    # nflverse stats use LA/LAC, schedules may use old codes in early years
    co["team"] = co["team"].replace({"STL": "LA", "SD": "LAC", "OAK": "LV"})
    return t.merge(co, on=["team", "season"], how="left")


def preseason_roster(rosters: pd.DataFrame) -> pd.DataFrame:
    """Who is on each team at the start of the season (week-1 roster)."""
    r = rosters[(rosters["week"] == rosters["week"].min()) & rosters["position"].isin(POS) & rosters["status"].isin(KEEP_STATUS)]
    return r.drop_duplicates("gsis_id")[["season", "team", "position", "gsis_id", "sleeper_id", "full_name", "birth_date",
                                         "years_exp", "rookie_year", "entry_year", "draft_number", "status"]]


def build_rows(season: int, roster: pd.DataFrame, depth: pd.DataFrame, ps: pd.DataFrame, ts: pd.DataFrame,
               players: pd.DataFrame | None = None) -> pd.DataFrame:
    """Features for every player on a preseason roster of `season` (uses seasons < `season` only)."""
    rows = roster.copy()
    rows["season"] = season
    rows["team"] = rows["team"].replace({"STL": "LA", "SD": "LAC", "OAK": "LV"})
    rows = rows.merge(depth[["gsis_id", "depth_rank"]].drop_duplicates("gsis_id"), on="gsis_id", how="left")
    rows["depth_rank"] = rows["depth_rank"].clip(upper=5)  # blank when the chart doesn't list him (the model handles blanks)
    bd = pd.to_datetime(rows["birth_date"], errors="coerce")
    if players is not None:
        bd2 = pd.to_datetime(rows[["gsis_id"]].merge(players[["gsis_id", "birth_date"]].drop_duplicates("gsis_id"), how="left")["birth_date"], errors="coerce")
        bd = bd.fillna(pd.Series(bd2.values, index=bd.index))
    rows["age"] = ((pd.Timestamp(f"{season}-09-01") - bd).dt.days / 365.25).fillna(26.0)
    rows["draft_pick"] = pd.to_numeric(rows["draft_number"], errors="coerce").fillna(300).clip(upper=300)
    rows["log_pick"] = np.log(rows["draft_pick"])
    rows["rookie"] = (pd.to_numeric(rows["rookie_year"].fillna(rows["entry_year"]), errors="coerce") >= season).astype(float)
    # last three seasons (per-game numbers are blank, not zero, for seasons he didn't play)
    pts = ps.assign(half=_half(ps))
    wsum = {c: 0.0 for c in OPP + ("half",)}
    wsh = {c: 0.0 for c in OPP}
    wg = 0.0
    idx = rows["gsis_id"]
    for k, wt in ((1, 1.0), (2, 0.7), (3, 0.5)):
        p = pts[pts["season"] == season - k].set_index("gsis_id")
        g = p["games"].reindex(idx).fillna(0).values
        rows[f"g{k}"] = g
        rows[f"same{k}"] = (p["team"].reindex(idx).values == rows["team"].values).astype(float)
        played = g > 0
        for c in OPP:
            rows[f"{c}_pg{k}"] = np.where(played, p[c + "_pg"].reindex(idx).values, np.nan)
            rows[f"{c}_sh{k}"] = np.where(played, p[c + "_sh"].reindex(idx).fillna(0).values, np.nan)
            wsum[c] = wsum[c] + wt * p[c].reindex(idx).fillna(0).values
            wsh[c] = wsh[c] + wt * g * np.nan_to_num(rows[f"{c}_sh{k}"].values)
        rows[f"ppg{k}"] = np.where(played, (p["half"] / p["games"]).reindex(idx).values, np.nan)
        wsum["half"] = wsum["half"] + wt * p["half"].reindex(idx).fillna(0).values
        wg = wg + wt * g
    # games-weighted averages over the last 3 seasons: an injury year doesn't erase a good player
    has = wg > 0
    for c in OPP:
        rows[f"{c}_w"] = np.where(has, wsum[c] / np.where(has, wg, 1), np.nan)
        rows[f"{c}_wsh"] = np.where(has, wsh[c] / np.where(has, wg, 1), np.nan)
    rows["ppg_w"] = np.where(has, wsum["half"] / np.where(has, wg, 1), np.nan)
    rows["g_w"] = wg
    # usage rank on his current team (1 = most opportunity last season among this roster's players at his position)
    rows["use"] = rows[["targets_w", "carries_w", "attempts_w"]].fillna(0).sum(axis=1)
    rows["use_rank"] = rows.groupby(["team", "position"])["use"].rank(ascending=False, method="first")
    # Not on the chart (data gaps, or hurt/suspended on the chart's date): fall back to last season's pecking order,
    # so a gap in the depth-chart data can't sink a star.
    rows["on_chart"] = rows["depth_rank"].notna().astype(float)
    rows["depth_rank"] = rows["depth_rank"].fillna(rows["use_rank"].clip(upper=5).where(rows["use"] > 0, 5))
    # career totals for efficiency rates (last 3 seasons)
    hist = ps[(ps["season"] < season) & (ps["season"] >= season - 3)]
    w = hist.assign(wt=hist["season"].map(lambda s: {1: 1.0, 2: 0.8, 3: 0.6}[season - s]))
    for name, (num, den) in RATES.items():
        n = (w[num] * w["wt"]).groupby(w["gsis_id"]).sum()
        dd = (w[den] * w["wt"]).groupby(w["gsis_id"]).sum()
        rows[f"r_{name}_n"] = n.reindex(rows["gsis_id"]).fillna(0).values
        rows[f"r_{name}_d"] = dd.reindex(rows["gsis_id"]).fillna(0).values
    # team context: last season's volume, coach change, targets/carries that left
    prev = ts[ts["season"] == season - 1].set_index("team")
    cur = ts[ts["season"] == season].set_index("team")
    for c in ("att", "car", "tgt"):
        rows[f"tm_{c}_pg1"] = prev[f"tm_{c}_pg"].reindex(rows["team"]).values
    rows["coach_change"] = (prev["coach"].reindex(rows["team"]).values != cur["coach"].reindex(rows["team"]).values).astype(float) if len(cur) else 0.0
    last = ps[ps["season"] == season - 1]
    on_team = set(zip(rows["team"], rows["gsis_id"]))
    for c in OPP:
        tot = last.groupby("team")[c].sum()
        stay = last[[(t, g) in on_team for t, g in zip(last["team"], last["gsis_id"])]].groupby("team")[c].sum()
        vac = (1 - stay.reindex(tot.index).fillna(0) / tot.replace(0, np.nan)).fillna(0)
        rows[f"vac_{c}"] = vac.reindex(rows["team"]).fillna(0.3).values
    for c in ("att", "car", "tgt"):
        rows[f"tm_{c}_pg1"] = rows[f"tm_{c}_pg1"].fillna(ts[f"tm_{c}_pg"].mean())
    for name in ("pass_yd", "pass_td", "rush_yd", "rush_td", "catch", "rec_yd", "rec_td"):
        d = rows[f"r_{name}_d"]
        rows[f"rr_{name}"] = np.where(d > 0, rows[f"r_{name}_n"] / d.where(d > 0, 1), np.nan)
    # his quarterback: the team's top QB on the depth chart, by shrunk yards per attempt
    qb = rows[rows["position"] == "QB"].sort_values(["team", "depth_rank", "use_rank"]).drop_duplicates("team")
    qbq = ((qb["r_pass_yd_n"] + 250 * 6.6) / (qb["r_pass_yd_d"] + 250)).groupby(qb["team"]).first()
    rows["qb_ypa"] = rows["team"].map(qbq).fillna(6.6)
    return rows


def _half(df: pd.DataFrame) -> pd.Series:
    return (0.04 * df["passing_yards"] + 4 * df["passing_tds"] - 2 * df["passing_interceptions"] + 0.1 * df["rushing_yards"]
            + 6 * df["rushing_tds"] + 0.1 * df["receiving_yards"] + 6 * df["receiving_tds"] - 2 * df["fumbles_lost"] + 0.5 * df["receptions"])


def attach_targets(rows: pd.DataFrame, ps: pd.DataFrame) -> pd.DataFrame:
    """What happened in the season (for training/grading only)."""
    s = rows["season"].iat[0]
    p = ps[ps["season"] == s].set_index("gsis_id")
    out = rows.copy()
    idx = out["gsis_id"]
    out["y_games"] = p["games"].reindex(idx).fillna(0).values
    for c in SUM_COLS + ["touches"]:
        out["y_" + c] = p[c].reindex(idx).fillna(0).values
    for c in OPP:
        out[f"y_{c}_pg"] = np.where(out["y_games"] > 0, out["y_" + c] / out["y_games"].clip(lower=1), np.nan)
    return out
