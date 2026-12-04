"""The season projection model: opportunity x efficiency, then games.

For each player:
  1. Opportunity per game (pass attempts, carries, targets): learned from his
     last three seasons, his share of team volume, depth chart spot, age, draft
     capital, team change and how much volume his team lost or added.
  2. Team check: a team's projected targets/carries/attempts can't add up to
     far more (or less) than a team really uses, so they are scaled toward a
     realistic team total.
  3. Efficiency (yards, TDs, catches, fumbles per opportunity): his own rates
     shrunk toward the position average. TD rates are shrunk hardest because
     they are mostly noise (regression to the mean).
  4. Games: expected games played from his history, age and position.
Expected stats = games x opportunity x efficiency, scored for any league.

Everything is fitted only on seasons before the one being projected.
"""
from __future__ import annotations

import os

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from .features import OPP, POS, RATES

SEASON_GAMES = lambda s: 17 if s >= 2021 else 16  # noqa: E731

BASE_FEATS = ["age", "log_pick", "rookie", "depth_rank", "coach_change", "tm_att_pg1", "tm_car_pg1", "tm_tgt_pg1",
              "vac_attempts", "vac_carries", "vac_targets"]
LAG_FEATS = [f"{c}_{kind}{k}" for c in OPP for kind in ("pg", "sh") for k in (1, 2, 3)] + \
            [f"g{k}" for k in (1, 2, 3)] + [f"same{k}" for k in (1, 2, 3)] + [f"ppg{k}" for k in (1, 2, 3)] + \
            [f"{c}_{kind}" for c in OPP for kind in ("w", "wsh")] + ["ppg_w", "g_w", "use_rank", "on_chart", "qb_ypa"] + \
            [f"rr_{n}" for n in ("pass_yd", "pass_td", "rush_yd", "rush_td", "catch", "rec_yd", "rec_td")]
# Last-season usage/efficiency signals (docs/backtests/market-signals.md); per team pass attempt stands in for per route.
SIGNAL_FEATS = ["ls_fd_per_team_att", "ls_yds_per_team_att", "ls_tgt_per_team_att", "ls_adot", "ls_run10_rate",
                "ls_pass_td_rate", "ls_rush_ppg", "ls_pts_per_dropback", "ls_td_pg"]
# Off by default. With FDL_SIGNAL_POS=QB,TE the season projection improved (2020-2025: mean miss 54.7 -> 54.5, rank
# accuracy 0.392 -> 0.406, QB better in 6 of 6 seasons) but the weekly model built on it got slightly worse
# (4.851 -> 4.860 per player-week, worse in 3 of 5 seasons), and the app uses the weekly numbers. Re-test once
# season numbers are used (2027 draft-day snapshots). docs/backtests/market-signals.md.
SIGNAL_POS = set(os.environ.get("FDL_SIGNAL_POS", "").split(",")) - {""}
FEATS = BASE_FEATS + LAG_FEATS + SIGNAL_FEATS

# Pseudo-opportunities of "average player" mixed into each rate (bigger = more regression to the mean).
SHRINK = {"pass_yd": 250, "pass_td": 900, "pass_int": 900, "rush_yd": 250, "rush_td": 600, "catch": 120,
          "rec_yd": 150, "rec_td": 500, "fum": 800}
TEAM_SCALE = 0.6   # how far to move a team's summed opportunity toward a realistic total (0 = not at all)
TEAM_COVER = 0.92  # share of a team's volume that goes to players on its preseason roster
GAMES_SHRINK = 0.0  # optional: move the learned games toward the position average (0.5 tested: slightly better ranks, worse bias)


def _gbm(seed=0):
    return HistGradientBoostingRegressor(max_iter=250, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=40,
                                         l2_regularization=1.0, random_state=seed)


class SeasonModel:
    def __init__(self, shrink=None, team_scale=TEAM_SCALE, team_cover=TEAM_COVER, games_shrink=GAMES_SHRINK):
        self.shrink = dict(SHRINK, **(shrink or {}))
        self.team_scale, self.team_cover, self.games_shrink = team_scale, team_cover, games_shrink

    # ---------- fit ----------
    def fit(self, train: pd.DataFrame) -> "SeasonModel":
        self.opp, self.games, self.feats = {}, {}, {}
        self.means = {}
        for pos in POS:
            d = train[train["position"] == pos]
            played = d[d["y_games"] > 0]
            # signal stats that don't apply to a position (e.g. QB TD rate for RBs) are all missing: leave them out
            self.feats[pos] = [c for c in FEATS if c not in SIGNAL_FEATS or (pos in SIGNAL_POS and c in d and d[c].notna().mean() > 0.02)]
            for c in OPP:
                m = _gbm()
                m.fit(played[self.feats[pos]], played[f"y_{c}_pg"], sample_weight=played["y_games"].clip(upper=17))
                self.opp[(pos, c)] = m
            frac = d["y_games"] / d["season"].map(SEASON_GAMES)
            m = _gbm()
            m.fit(d[self.feats[pos]], frac.clip(0, 1))
            self.games[pos] = m
            # average share of games played by players who were real contributors the year before
            vet = d[d["g1"] >= 8]
            self.means[(pos, "games")] = float((vet["y_games"] / vet["season"].map(SEASON_GAMES)).clip(0, 1).mean()) if len(vet) else float(frac.mean())
            for name, (num, den) in RATES.items():
                yn = played["y_" + num].sum()
                yd = played["y_" + den].sum()
                self.means[(pos, name)] = yn / yd if yd > 0 else 0.0
        # how much of a team's volume is usually on its preseason roster: learned, not assumed
        self.team_totals = train.groupby(["season", "team"])[["y_attempts", "y_carries", "y_targets"]].sum().mean()
        return self

    # ---------- predict ----------
    def predict(self, rows: pd.DataFrame) -> pd.DataFrame:
        out = rows[["gsis_id", "sleeper_id", "full_name", "position", "team", "season", "age", "depth_rank"]].copy()
        n_games = SEASON_GAMES(int(rows["season"].iat[0]))
        out["games"] = 0.0
        for c in OPP:
            out[c + "_pg"] = 0.0
        for pos in POS:
            sel = rows["position"] == pos
            if not sel.any():
                continue
            X = rows.loc[sel, self.feats[pos]]
            g = np.clip(self.games[pos].predict(X), 0, 1)
            if self.games_shrink > 0:
                g = (1 - self.games_shrink) * g + self.games_shrink * self.means[(pos, "games")] * (rows.loc[sel, "use"].values > 0) \
                    + self.games_shrink * g * (rows.loc[sel, "use"].values <= 0)
            out.loc[sel, "games"] = g * n_games
            for c in OPP:
                out.loc[sel, c + "_pg"] = np.clip(self.opp[(pos, c)].predict(X), 0, None)
        self._team_check(out, rows)
        for name, (num, den) in RATES.items():
            k = self.shrink[name]
            mean = out["position"].map(lambda p: self.means[(p, name)])
            n, d = rows[f"r_{name}_n"].values, rows[f"r_{name}_d"].values
            out["rate_" + name] = (n + k * mean) / (d + k)
        g = out["games"]
        out["attempts"] = g * out["attempts_pg"]
        out["carries"] = g * out["carries_pg"]
        out["targets"] = g * out["targets_pg"]
        out["passing_yards"] = out["attempts"] * out["rate_pass_yd"]
        out["passing_tds"] = out["attempts"] * out["rate_pass_td"]
        out["passing_interceptions"] = out["attempts"] * out["rate_pass_int"]
        out["rushing_yards"] = out["carries"] * out["rate_rush_yd"]
        out["rushing_tds"] = out["carries"] * out["rate_rush_td"]
        out["receptions"] = out["targets"] * out["rate_catch"]
        out["receiving_yards"] = out["targets"] * out["rate_rec_yd"]
        out["receiving_tds"] = out["targets"] * out["rate_rec_td"]
        out["fumbles_lost"] = (out["carries"] + out["receptions"]) * out["rate_fum"]
        return out

    def _team_check(self, out: pd.DataFrame, rows: pd.DataFrame) -> None:
        if self.team_scale <= 0:
            return
        n_games = SEASON_GAMES(int(rows["season"].iat[0]))
        for c, tm in (("attempts", "tm_att_pg1"), ("carries", "tm_car_pg1"), ("targets", "tm_tgt_pg1")):
            league = rows.groupby("team")[tm].first().mean()
            # realistic team total: last season's volume, regressed halfway to the league average
            want = (0.5 * rows.groupby("team")[tm].first() + 0.5 * league) * n_games * self.team_cover
            have = (out["games"] * out[c + "_pg"]).groupby(out["team"]).sum()
            f = (want / have.replace(0, np.nan)).fillna(1.0).clip(0.6, 1.6) ** self.team_scale
            out[c + "_pg"] *= out["team"].map(f).fillna(1.0).values


def score(df: pd.DataFrame, rec: float = 0.5, pass_td: float = 4.0) -> pd.Series:
    """Fantasy points for a frame with season (or weekly) stat columns."""
    return std_points(df) + rec * df["receptions"] + (pass_td - 4) * df["passing_tds"]


def std_points(df: pd.DataFrame) -> pd.Series:
    return (0.04 * df["passing_yards"] + 4 * df["passing_tds"] - 2 * df["passing_interceptions"]
            + 0.1 * df["rushing_yards"] + 6 * df["rushing_tds"] + 0.1 * df["receiving_yards"] + 6 * df["receiving_tds"]
            - 2 * df["fumbles_lost"])
