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
# v3 (Dec 2026, FantasyPros-style ranking work): quality of targets and the latest game
#   l3_ays / l3_wopr: air-yards share and weighted opportunity (1.5 x target share + 0.7 x air-yards share), last 3 games
#   l1_half / l1_tgt / l1_car: last game played;  std_snap: snap share over the season so far;  walk_on: no preseason number
FEATS_V3 = FEATS_V2 + ["l3_ays", "l3_wopr", "l1_half", "l1_tgt", "l1_car", "std_snap", "walk_on"]
# v4: red-zone role (season to date, from play-by-play) and whether the team's starting QB is Doubtful/Out this week
FEATS_V4 = FEATS_V3 + ["rz_tgt_sh", "rz_car_sh", "gl_car_pg", "rz_opp_pg", "qb_out"]


def add_redzone(rows: pd.DataFrame, rz: pd.DataFrame) -> pd.DataFrame:
    """Season-to-date red-zone shares BEFORE each row's week (only games already played)."""
    if rz is None or rz.empty:
        for c in ("rz_tgt_sh", "rz_car_sh", "gl_car_pg", "rz_opp_pg"):
            rows[c] = np.nan
        return rows
    z = rz.sort_values("week")
    out = []
    for (s, gid), g in z.groupby(["season", "gsis_id"]):
        cs = g[["rz_tgt", "rz_car", "gl_car", "tm_rz_tgt", "tm_rz_car"]].cumsum()
        out.append(pd.DataFrame({"season": s, "gsis_id": gid, "rz_week": g["week"].values, "c_tgt": cs["rz_tgt"].values,
                                 "c_car": cs["rz_car"].values, "c_gl": cs["gl_car"].values, "c_ttgt": cs["tm_rz_tgt"].values,
                                 "c_tcar": cs["tm_rz_car"].values, "c_n": np.arange(1, len(g) + 1)}))
    c = pd.concat(out, ignore_index=True).sort_values("rz_week")
    r = rows.reset_index().rename(columns={"index": "_i"})
    r["_wk"] = (r["week"] - 1).astype("int64")
    r["season"] = r["season"].astype("int64")
    c["_season"] = c["season"].astype("int64")
    c = c.drop(columns=["season"]).rename(columns={"_season": "season"})
    c["rz_week"] = c["rz_week"].astype("int64")
    r = pd.merge_asof(r.sort_values("_wk"), c.rename(columns={"rz_week": "_wk"}), on="_wk", by=["season", "gsis_id"],
                      direction="backward")
    r["rz_tgt_sh"] = r["c_tgt"] / r["c_ttgt"].replace(0, np.nan)
    r["rz_car_sh"] = r["c_car"] / r["c_tcar"].replace(0, np.nan)
    r["gl_car_pg"] = r["c_gl"] / r["c_n"]
    r["rz_opp_pg"] = (r["c_tgt"] + r["c_car"]) / r["c_n"]
    r = r.sort_values("_i").set_index("_i")
    r.index.name = None
    return r.drop(columns=["_wk", "c_tgt", "c_car", "c_gl", "c_ttgt", "c_tcar", "c_n"])


def add_qb_out(rows: pd.DataFrame) -> pd.DataFrame:
    """1 if the QB with the most pass attempts on the team (last 3 games) is Doubtful/Out this week."""
    q = rows[rows["position"] == "QB"].sort_values("l3_att", ascending=False).drop_duplicates(["season", "week", "team"])
    q = q[q["l3_att"].fillna(0) >= 15][["season", "week", "team", "inj"]].rename(columns={"inj": "_qinj"})
    rows = rows.merge(q, on=["season", "week", "team"], how="left")
    rows["qb_out"] = (rows["_qinj"].fillna(0) >= 2).astype(float)
    return rows.drop(columns=["_qinj"])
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


def walk_ons(pre: pd.DataFrame, cur: pd.DataFrame, season: int) -> pd.DataFrame:
    """Players who have played this season but had no preseason projection (signed late, undrafted, called up).
    Their preseason columns stay empty; the model learns from what they have done since (walk_on = 1)."""
    have = set(pre["gsis_id"])
    c = cur[~cur["gsis_id"].isin(have) & cur["position"].isin(["QB", "RB", "WR", "TE"])].sort_values("week")
    if c.empty:
        return pre.iloc[0:0]
    last = c.groupby("gsis_id").last().reset_index()
    name = last["name"] if "name" in last else None
    return pd.DataFrame({"gsis_id": last["gsis_id"], "sleeper_id": None, "full_name": name, "position": last["position"],
                         "team": last["team"], "season": season, "walk_on": 1.0})


def build_week_rows(season: int, pre: pd.DataFrame, wp: pd.DataFrame, vg: pd.DataFrame, dfa: pd.DataFrame,
                    inj: pd.DataFrame | None, weeks: range, snaps: pd.DataFrame | None = None,
                    with_walk_ons: bool = False) -> pd.DataFrame:
    """One row per (player, week) for players with a preseason projection (plus, with_walk_ons, players who have played
    this season without one). Uses only weeks before `week` + pregame info."""
    pre = pre[pre["season"] == season].copy()
    cur = wp[wp["season"] == season]
    pre["walk_on"] = 0.0
    if with_walk_ons:
        pre = pd.concat([pre, walk_ons(pre, cur, season)], ignore_index=True)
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
                              np.nan, np.nan, np.nan) + (np.nan,) * 6)
                continue
            l3 = h.tail(3)
            sn = snap_by.get(gid)
            sn = sn[sn.index < w] if sn is not None else None
            stats.append((len(h), h["y_std"].mean(), h["y_rec"].mean(), h["y_ptd"].mean(), h["attempts"].mean(), h["carries"].mean(),
                          h["targets"].mean(), l3["half"].mean(), l3["targets"].mean(), l3["carries"].mean(), l3["attempts"].mean(),
                          l3["tgt_sh"].mean(), l3["car_sh"].mean(), h["team"].iat[-1],
                          sn.iat[-1] if sn is not None and len(sn) else np.nan, sn.tail(3).mean() if sn is not None and len(sn) else np.nan,
                          float(w - h["week"].iat[-1]),
                          l3["air_yards_share"].mean() if "air_yards_share" in l3 else np.nan,
                          l3["wopr"].mean() if "wopr" in l3 else np.nan,
                          h["half"].iat[-1], h["targets"].iat[-1], h["carries"].iat[-1],
                          sn.mean() if sn is not None and len(sn) else np.nan))
        s = pd.DataFrame(stats, columns=["n", "std_pts", "std_rec", "std_ptd", "std_att", "std_car", "std_tgt", "l3_pts", "l3_tgt",
                                         "l3_car", "l3_att", "l3_tgt_sh", "l3_car_sh", "cur_team", "snap_l1", "snap_l3", "gap",
                                         "l3_ays", "l3_wopr", "l1_half", "l1_tgt", "l1_car", "std_snap"],
                         index=base.index)
        base = pd.concat([base, s], axis=1)
        base["team"] = base["cur_team"].fillna(base["team"])
        out.append(base.drop(columns=["cur_team"]))
    rows = pd.concat(out, ignore_index=True)
    rows = rows[(rows["walk_on"] == 0) | (rows["n"] > 0)]  # a walk-on only once he has played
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


PLAY_FEATS = ["inj", "prac", "gap", "n", "snap_l1", "snap_l3", "std_snap", "depth_rank", "pre_pts", "l3_pts", "l1_half", "walk_on",
              "is_qb", "is_rb", "is_wr", "is_te", "week"]


class PlayModel:
    """Chance a player suits up this week, from what is known on Friday (injury report, practice, whether he has been
    playing, snap share, depth chart). Rankings need expected points = chance he plays x points if he plays."""

    def fit(self, rows: pd.DataFrame) -> "PlayModel":
        from sklearn.ensemble import HistGradientBoostingClassifier
        self.m = HistGradientBoostingClassifier(max_iter=200, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=80,
                                                l2_regularization=1.0, random_state=0)
        self.m.fit(rows[PLAY_FEATS], rows["played"].astype(int))
        return self

    def predict(self, rows: pd.DataFrame) -> np.ndarray:
        return self.m.predict_proba(rows[PLAY_FEATS])[:, 1]


class WeeklyModel:
    def __init__(self, feats: list[str] | None = None):
        self.feats = feats or FEATS

    def fit(self, rows: pd.DataFrame) -> "WeeklyModel":
        d = rows[rows["played"]]
        self.models = {}
        for t in TARGETS:
            kw = dict(max_iter=300, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=80, l2_regularization=1.0, random_state=0)
            kw.update(getattr(self, "params", None) or {})
            m = HistGradientBoostingRegressor(**kw)
            m.fit(d[self.feats], d[t])
            self.models[t] = m
        return self

    def predict(self, rows: pd.DataFrame) -> pd.DataFrame:
        out = rows[["gsis_id", "sleeper_id", "full_name", "position", "team", "season", "week", "opp", "inj"]].copy()
        for t in TARGETS:
            out[t.replace("y_", "p_")] = np.clip(self.models[t].predict(rows[self.feats]), 0 if t != "y_std" else -2, None)
        return out


# ---- Weekly rankings (our own numbers only), graded the FantasyPros way: research/fp-accuracy, docs/backtests/fantasypros-accuracy.md
# Recipe picked on 2021-2025 and confirmed on 2026 weeks 1-12 (not used to pick it): v3 features incl. walk-ons, a smoother
# model (bigger leaves), 20% of the season-to-date average mixed in, times the chance he plays.
# Jan 2027: + team-first features (teamctx.py: team pace/plays/pass rate, what the defense allows, expected volume x his
# share), averaged over 5 seeds. 2026 wk 1-16 +1.17% -> +0.66% vs consensus, 2021-25 +0.52% -> +0.47%
# (docs/backtests/top-down-rankings.md).
from .teamctx import TD_FEATS  # noqa: E402

RANK_FEATS = FEATS_V3 + TD_FEATS
RANK_PARAMS = {"min_samples_leaf": 200, "max_leaf_nodes": 15}
RANK_TO_DATE = 0.2
RANK_SEEDS = (0, 1, 2, 3, 4)


def to_date_avg(rows: pd.DataFrame, rec: float = 0.5) -> pd.Series:
    """Season-to-date half-PPR average, shrunk toward the preseason number (4 games of it mixed in)."""
    sh = rows["std_pts"] + rec * rows["std_rec"]
    ph = rows["pre_pts"] + rec * rows["pre_rec"]
    return pd.Series(np.where(rows["n"] > 0, (4 * ph.fillna(sh) + rows["n"] * sh.fillna(0)) / (4 + rows["n"]), ph), index=rows.index)


class RankingModel:
    """Points if he plays (smoother weekly model + season-to-date) and the chance he plays; ranks use their product."""

    def fit(self, rows: pd.DataFrame) -> "RankingModel":
        """rows need the team-first columns (teamctx.add_topdown)."""
        self.pts = []
        for sd in RANK_SEEDS:
            m = WeeklyModel(RANK_FEATS)
            m.params = {**RANK_PARAMS, "random_state": sd}
            self.pts.append(m.fit(rows))
        self.play = PlayModel().fit(rows)
        return self

    def predict(self, rows: pd.DataFrame) -> pd.DataFrame:
        ps = [m.predict(rows) for m in self.pts]
        model = pd.Series(np.mean([(p["p_std"] + 0.5 * p["p_rec"]).to_numpy() for p in ps], axis=0), index=rows.index)
        td = to_date_avg(rows).fillna(model)
        out = rows[["gsis_id", "sleeper_id", "full_name", "position", "team", "opp", "week", "inj", "walk_on"]].copy()
        out["pts"] = ((1 - RANK_TO_DATE) * model + RANK_TO_DATE * td).values
        out["play"] = self.play.predict(rows)
        out.loc[out["inj"] >= 3, "play"] = 0.0
        out["xpts"] = out["pts"] * out["play"]
        return out


def ranking_lists(pred: pd.DataFrame, depth: dict | None = None) -> dict:
    """Positional lists, best first, cut to `depth` (deeper than FantasyPros' minimum 20 QB / 50 RB / 60 WR / 15 TE)."""
    depth = depth or {"QB": 40, "RB": 80, "WR": 110, "TE": 45}
    out = {}
    for pos, n in depth.items():
        d = pred[pred["position"] == pos].sort_values("xpts", ascending=False).head(n)
        out[pos] = [{"gsis_id": r.gsis_id, "sleeper_id": r.sleeper_id if isinstance(r.sleeper_id, str) and r.sleeper_id not in ("", "None", "nan") else None,
                     "name": r.full_name, "team": r.team, "opp": r.opp, "pts": round(float(r.pts), 2), "play": round(float(r.play), 3),
                     "xpts": round(float(r.xpts), 2),
                     "injury": {1: "Questionable", 2: "Doubtful", 3: "Out"}.get(int(r.inj))} for r in d.itertuples()]
    return out
