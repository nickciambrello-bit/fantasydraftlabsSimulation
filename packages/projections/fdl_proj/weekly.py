"""Weekly projections: this week's expected stat line for every player.

Starts from the preseason projection (per game) and updates it with what has
happened so far this season, weighting recent games more, then adjusts for
this week's game: the Vegas team total (how many points his team is expected
to score), the opponent's points allowed to his position, home/away and the
injury report. A learned model (gradient boosting) does the weighting; every
input is something known before kickoff.

Output is the same three-part line the engine uses: [standard points,
receptions, passing TDs], so any league's scoring can be applied.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from .model import std_points

INJ = {"Questionable": 1, "Doubtful": 2, "Out": 3}
PRAC = {"Full Participation in Practice": 0, "Limited Participation in Practice": 1, "Did Not Participate In Practice": 2}
FEATS = ["pre_pts", "pre_rec", "pre_ptd", "pre_att", "pre_car", "pre_tgt", "n", "std_pts", "std_rec", "std_ptd", "std_att",
         "std_car", "std_tgt", "l3_pts", "l3_tgt", "l3_car", "l3_att", "l3_tgt_sh", "l3_car_sh", "implied", "implied_rel", "spread", "home",
         "def_rel", "inj", "prac", "depth_rank", "is_qb", "is_rb", "is_wr", "is_te", "week"]
# v2 (Dec 2026): playing time and role changes, the weekly model's biggest misses.
#   snap_l1 / snap_l3: offensive snap share last game / last 3 games played
#   gap: weeks since he last played (1 = played last week; big = coming back from injury)
#   vac_tgt / vac_car: target and carry share of teammates who played recently but are Doubtful/Out this week
FEATS_V2 = FEATS + ["snap_l1", "snap_l3", "gap", "vac_tgt", "vac_car"]
TARGETS = ("y_std", "y_rec", "y_ptd")


def vegas(schedules: pd.DataFrame) -> pd.DataFrame:
    """Implied points per team-game from the spread and total (known before kickoff)."""
    g = schedules.dropna(subset=["spread_line", "total_line"])
    rename = {"STL": "LA", "SD": "LAC", "OAK": "LV"}
    home = pd.DataFrame({"season": g.season, "week": g.week, "team": g.home_team.replace(rename), "opp": g.away_team.replace(rename),
                         "home": 1.0, "implied": (g.total_line + g.spread_line) / 2, "spread": g.spread_line})
    away = pd.DataFrame({"season": g.season, "week": g.week, "team": g.away_team.replace(rename), "opp": g.home_team.replace(rename),
                         "home": 0.0, "implied": (g.total_line - g.spread_line) / 2, "spread": -g.spread_line})
    v = pd.concat([home, away], ignore_index=True)
    v["implied_rel"] = v["implied"] - v.groupby("season")["implied"].transform("mean")
    return v


def weekly_points(weekly: pd.DataFrame) -> pd.DataFrame:
    d = weekly.copy()
    d["y_std"] = std_points(d)
    d["y_rec"] = d["receptions"]
    d["y_ptd"] = d["passing_tds"]
    d["half"] = d["y_std"] + 0.5 * d["y_rec"]
    d["tgt_sh"] = d["targets"] / d["tm_targets"].replace(0, np.nan)
    d["car_sh"] = d["carries"] / d["tm_carries"].replace(0, np.nan)
    return d


def defense_allowed(wp: pd.DataFrame) -> pd.DataFrame:
    """Opponent's half-PPR points allowed to each position, season to date BEFORE each week, vs league average (shrunk)."""
    a = wp.groupby(["season", "week", "opponent_team", "position"])["half"].sum().reset_index()
    a = a.sort_values(["season", "opponent_team", "position", "week"])
    g = a.groupby(["season", "opponent_team", "position"])["half"]
    a["cum"] = g.cumsum() - a["half"]
    a["games"] = g.cumcount()
    lg = a.groupby(["season", "position"])["half"].transform("mean")
    k = 4.0  # games of league average mixed in
    a["def_rel"] = ((a["cum"] + k * lg) / (a["games"] + k)) / lg - 1
    return a.rename(columns={"opponent_team": "opp"})[["season", "week", "opp", "position", "def_rel"]]


def latest_defense(wp: pd.DataFrame, season: int, k: float = 4.0) -> pd.DataFrame:
    """Each defense's half-PPR points allowed per position through all its games so far this season, vs league average
    (same shrinkage as defense_allowed). For projecting a week that hasn't been played."""
    a = wp[wp["season"] == season].groupby(["week", "opponent_team", "position"])["half"].sum().reset_index()
    if a.empty:
        return pd.DataFrame(columns=["opp", "position", "def_rel_latest"])
    lg = a.groupby("position")["half"].mean()
    g = a.groupby(["opponent_team", "position"])["half"].agg(["sum", "count"]).reset_index()
    avg = g["position"].map(lg)
    g["def_rel_latest"] = ((g["sum"] + k * avg) / (g["count"] + k)) / avg - 1
    return g.rename(columns={"opponent_team": "opp"})[["opp", "position", "def_rel_latest"]]


def build_week_rows(season: int, pre: pd.DataFrame, wp: pd.DataFrame, vg: pd.DataFrame, dfa: pd.DataFrame,
                    inj: pd.DataFrame | None, weeks: range, snaps: pd.DataFrame | None = None) -> pd.DataFrame:
    """One row per (player, week) for players with a preseason projection. Uses only weeks before `week` + pregame info."""
    pre = pre[pre["season"] == season]
    cur = wp[wp["season"] == season]
    out = []
    by_player = {k: g.sort_values("week") for k, g in cur.groupby("gsis_id")}
    snap_by = {}
    if snaps is not None and len(snaps):
        sc = snaps[snaps["season"] == season]
        snap_by = {k: g.set_index("week")["offense_pct"].sort_index() for k, g in sc.groupby("gsis_id")}
    for w in weeks:
        base = pre.copy()
        base["week"] = w
        stats = []
        for gid in base["gsis_id"]:
            g = by_player.get(gid)
            h = g[g["week"] < w] if g is not None else None
            if h is None or h.empty:
                stats.append((0, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan, None,
                              np.nan, np.nan, np.nan))
                continue
            l3 = h.tail(3)
            sn = snap_by.get(gid)
            sn = sn[sn.index < w] if sn is not None else None
            stats.append((len(h), h["y_std"].mean(), h["y_rec"].mean(), h["y_ptd"].mean(), h["attempts"].mean(), h["carries"].mean(),
                          h["targets"].mean(), l3["half"].mean(), l3["targets"].mean(), l3["carries"].mean(), l3["attempts"].mean(),
                          l3["tgt_sh"].mean(), l3["car_sh"].mean(), h["team"].iat[-1],
                          sn.iat[-1] if sn is not None and len(sn) else np.nan, sn.tail(3).mean() if sn is not None and len(sn) else np.nan,
                          float(w - h["week"].iat[-1])))
        s = pd.DataFrame(stats, columns=["n", "std_pts", "std_rec", "std_ptd", "std_att", "std_car", "std_tgt", "l3_pts", "l3_tgt",
                                         "l3_car", "l3_att", "l3_tgt_sh", "l3_car_sh", "cur_team", "snap_l1", "snap_l3", "gap"],
                         index=base.index)
        base = pd.concat([base, s], axis=1)
        base["team"] = base["cur_team"].fillna(base["team"])
        out.append(base.drop(columns=["cur_team"]))
    rows = pd.concat(out, ignore_index=True)
    rows = rows.merge(vg[vg["season"] == season][["week", "team", "opp", "home", "implied", "implied_rel", "spread"]], on=["week", "team"], how="inner")
    rows = rows.merge(dfa[dfa["season"] == season][["week", "opp", "position", "def_rel"]], on=["week", "opp", "position"], how="left")
    if rows["def_rel"].isna().any():
        # A week not played yet has no rows in dfa: use the opponent's numbers through its latest game instead of 0
        # (otherwise the live projection ignores the matchup the model was trained with).
        rows = rows.merge(latest_defense(wp, season), on=["opp", "position"], how="left")
        rows["def_rel"] = rows["def_rel"].fillna(rows.pop("def_rel_latest"))
    rows["def_rel"] = rows["def_rel"].fillna(0)
    if inj is not None and len(inj):
        i = inj[inj["season"] == season][["week", "gsis_id", "report_status", "practice_status"]].drop_duplicates(["week", "gsis_id"])
        rows = rows.merge(i, on=["week", "gsis_id"], how="left")
        rows["inj"] = rows["report_status"].map(INJ).fillna(0)
        rows["prac"] = rows["practice_status"].map(PRAC).fillna(0)
        rows = rows.drop(columns=["report_status", "practice_status"])
    else:
        rows["inj"] = 0.0
        rows["prac"] = 0.0
    for p in ("QB", "RB", "WR", "TE"):
        rows["is_" + p.lower()] = (rows["position"] == p).astype(float)
    # volume freed up by teammates who have been playing but are Doubtful/Out this week
    away = (rows["inj"] >= 2) & (rows["gap"] <= 2)
    for c, src in (("vac_tgt", "l3_tgt_sh"), ("vac_car", "l3_car_sh")):
        v = rows[src].where(away, 0).fillna(0)
        rows[c] = v.groupby([rows["team"], rows["week"]]).transform("sum") - v
    # what happened (training / grading only); players without a stat line did not play
    y = cur[["gsis_id", "week", "y_std", "y_rec", "y_ptd", "half"]]
    rows = rows.merge(y, on=["gsis_id", "week"], how="left")
    rows["played"] = rows["y_std"].notna()
    return rows


class WeeklyModel:
    def __init__(self, feats: list[str] | None = None):
        self.feats = feats or FEATS

    def fit(self, rows: pd.DataFrame) -> "WeeklyModel":
        d = rows[rows["played"]]
        self.models = {}
        for t in TARGETS:
            m = HistGradientBoostingRegressor(max_iter=300, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=80,
                                              l2_regularization=1.0, random_state=0)
            m.fit(d[self.feats], d[t])
            self.models[t] = m
        return self

    def predict(self, rows: pd.DataFrame) -> pd.DataFrame:
        out = rows[["gsis_id", "sleeper_id", "full_name", "position", "team", "season", "week", "opp", "inj"]].copy()
        for t in TARGETS:
            out[t.replace("y_", "p_")] = np.clip(self.models[t].predict(rows[self.feats]), 0 if t != "y_std" else -2, None)
        return out
