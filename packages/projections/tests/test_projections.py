"""Offline tests (no downloads): sources declare their terms, scoring is right,
the model fits and predicts on synthetic data, ranges behave."""
import os
import sys
import unittest

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fdl_proj.features import OPP, RATES, player_seasons, prep_weekly  # noqa: E402
from fdl_proj.model import FEATS, SeasonModel, score  # noqa: E402
from fdl_proj.ranges import apply_ranges, fit_ranges  # noqa: E402
from fdl_proj.sources import describe_sources  # noqa: E402


class Sources(unittest.TestCase):
    def test_every_source_states_its_terms(self):
        src = describe_sources()
        self.assertGreaterEqual(len(src), 3)
        for s in src:
            for k in ("terms", "terms_url", "attribution", "personal_use", "public_free_tool", "commercial"):
                self.assertTrue(s[k], f"{s['key']} is missing {k}")

    def test_market_sources_never_shown_raw(self):
        for s in describe_sources():
            if s["key"] in ("sleeper", "fantasypros"):
                self.assertFalse(s["show_raw_publicly"])


class Scoring(unittest.TestCase):
    def test_half_ppr_line(self):
        d = pd.DataFrame([{"passing_yards": 250, "passing_tds": 2, "passing_interceptions": 1, "rushing_yards": 20, "rushing_tds": 0,
                           "receiving_yards": 0, "receiving_tds": 0, "fumbles_lost": 0, "receptions": 0}])
        self.assertAlmostEqual(score(d, 0.5).iat[0], 10 + 8 - 2 + 2)
        self.assertAlmostEqual(score(d, 0.5, pass_td=6).iat[0], 22)


def synthetic(n_seasons=4, per=240, seed=0):
    rng = np.random.default_rng(seed)
    rows = []
    for s in range(2018, 2018 + n_seasons):
        for i in range(per):
            pos = ["QB", "RB", "WR", "TE"][i % 4]
            r = {f: rng.random() * 10 for f in FEATS}
            r.update(season=s, position=pos, team=f"T{i % 8}", gsis_id=f"p{i}", sleeper_id=str(i), full_name=f"P{i}",
                     age=25.0, depth_rank=1 + i % 3, use=float(i % 5))
            base = r["targets_pg1"] if pos in ("WR", "TE") else r["carries_pg1"]
            r["y_games"] = float(rng.integers(0, 18))
            for c in OPP:
                r[f"y_{c}_pg"] = base * (3 if c == "attempts" and pos == "QB" else 1) + rng.normal()
            for name, (num, den) in RATES.items():
                r[f"r_{name}_n"], r[f"r_{name}_d"] = 5.0, 50.0
                r["y_" + num] = 5.0
                r["y_" + den] = 50.0
            rows.append(r)
    return pd.DataFrame(rows)


class Model(unittest.TestCase):
    def test_fit_predict(self):
        d = synthetic()
        m = SeasonModel().fit(d[d.season < 2021])
        p = m.predict(d[d.season == 2021])
        self.assertEqual(len(p), 240)
        self.assertTrue((p["games"] >= 0).all() and (p["games"] <= 17).all())
        self.assertTrue((p["targets"] >= 0).all())
        self.assertTrue(np.isfinite(score(p, 0.5)).all())
        p2 = SeasonModel(games_shrink=0.5).fit(d[d.season < 2021]).predict(d[d.season == 2021])
        self.assertTrue((p2["games"] <= 17).all())

    def test_shrinkage_pulls_small_samples_to_the_mean(self):
        d = synthetic()
        m = SeasonModel().fit(d[d.season < 2021])
        t = d[d.season == 2021].copy()
        t["r_rec_td_n"], t["r_rec_td_d"] = 3.0, 6.0  # 50% TD rate on 6 targets: noise
        p = m.predict(t)
        self.assertLess(p["rate_rec_td"].max(), 0.15)


class Features(unittest.TestCase):
    def test_shares(self):
        w = pd.DataFrame([
            {"gsis_id": "a", "season": 2024, "week": 1, "team": "X", "targets": 6, "carries": 0, "attempts": 0},
            {"gsis_id": "b", "season": 2024, "week": 1, "team": "X", "targets": 4, "carries": 10, "attempts": 0},
        ])
        for c in ["completions", "passing_yards", "passing_tds", "passing_interceptions", "rushing_yards", "rushing_tds", "receptions",
                  "receiving_yards", "receiving_tds", "sack_fumbles_lost", "rushing_fumbles_lost", "receiving_fumbles_lost",
                  "passing_2pt_conversions", "rushing_2pt_conversions", "receiving_2pt_conversions"]:
            w[c] = 0
        ps = player_seasons(prep_weekly(w)).set_index("gsis_id")
        self.assertAlmostEqual(ps.at["a", "targets_sh"], 0.6)
        self.assertAlmostEqual(ps.at["b", "carries_sh"], 1.0)


class Ranges(unittest.TestCase):
    def test_floor_below_ceiling(self):
        rng = np.random.default_rng(1)
        p = pd.DataFrame({"position": ["RB"] * 400, "proj_half": rng.uniform(30, 300, 400)})
        p["actual_half"] = p["proj_half"] * rng.lognormal(0, 0.4, 400)
        r = fit_ranges(p)
        a = apply_ranges(p["proj_half"], p["position"], r)
        self.assertTrue((a["p10"] < a["p90"]).all())
        inside = ((p["actual_half"] >= a["p10"]) & (p["actual_half"] <= a["p90"])).mean()
        self.assertGreater(inside, 0.7)


if __name__ == "__main__":
    unittest.main()


class WeeklyV2(unittest.TestCase):
    def test_v2_features_and_fit(self):
        from fdl_proj.weekly import FEATS as WF, FEATS_V2, WeeklyModel
        self.assertTrue(set(WF) < set(FEATS_V2))
        for f in ("snap_l1", "snap_l3", "gap", "vac_tgt", "vac_car"):
            self.assertIn(f, FEATS_V2)
        rng = np.random.default_rng(1)
        n = 600
        d = pd.DataFrame({f: rng.random(n) for f in FEATS_V2})
        d["snap_l1"] = np.where(rng.random(n) < 0.1, np.nan, d["snap_l1"])  # missing snaps are allowed
        d["played"] = True
        d["y_std"] = 10 * d["snap_l3"] + rng.normal(size=n)
        d["y_rec"] = d["y_ptd"] = 1.0
        for c in ("gsis_id", "sleeper_id", "full_name", "position", "team", "season", "week", "opp", "inj"):
            d[c] = 0
        p = WeeklyModel(FEATS_V2).fit(d).predict(d)
        self.assertGreater(np.corrcoef(p["p_std"], d["snap_l3"])[0, 1], 0.8)


class WeeklyRankings(unittest.TestCase):
    """Our own weekly rankings (research/fp-accuracy, docs/backtests/fantasypros-accuracy.md)."""

    def _rows(self, n=800, seed=2):
        from fdl_proj.weekly import PLAY_FEATS, RANK_FEATS
        rng = np.random.default_rng(seed)
        d = pd.DataFrame({f: rng.random(n) for f in set(RANK_FEATS) | set(PLAY_FEATS)})
        d["inj"] = rng.integers(0, 4, n).astype(float)
        d["played"] = (d["inj"] < 2) | (rng.random(n) < 0.1)
        d.loc[d["inj"] == 3, "played"] = False
        d["y_std"] = 15 * d["l3_pts"] + rng.normal(size=n)
        d["y_rec"] = d["y_ptd"] = 1.0
        d["pre_pts"], d["pre_rec"], d["std_pts"], d["std_rec"] = 10.0, 2.0, 12.0, 4.0
        d["n"] = rng.integers(0, 10, n)
        d["walk_on"] = 0.0
        for c in ("gsis_id", "sleeper_id", "full_name", "team", "opp"):
            d[c] = [f"{c}{i}" for i in range(n)]
        d["position"] = rng.choice(["QB", "RB", "WR", "TE"], n)
        d["season"], d["week"] = 2025, 5
        return d

    def test_ranks_sort_by_expected_points_and_out_players_get_zero(self):
        from fdl_proj.weekly import RankingModel, ranking_lists
        d = self._rows()
        p = RankingModel().fit(d).predict(d)
        self.assertTrue((p.loc[p["inj"] == 3, "xpts"] == 0).all())
        self.assertGreater(p.loc[p["inj"] == 0, "play"].mean(), p.loc[p["inj"] == 2, "play"].mean())
        lists = ranking_lists(p, {"QB": 10, "RB": 10, "WR": 10, "TE": 10})
        for pos, rows in lists.items():
            self.assertLessEqual(len(rows), 10)
            x = [r["xpts"] for r in rows]
            self.assertEqual(x, sorted(x, reverse=True))
            self.assertTrue(all(r["sleeper_id"] for r in rows))

    def test_to_date_avg_shrinks_toward_preseason(self):
        from fdl_proj.weekly import to_date_avg
        d = pd.DataFrame({"std_pts": [20.0, np.nan], "std_rec": [0.0, np.nan], "pre_pts": [10.0, 8.0], "pre_rec": [0.0, 2.0], "n": [4, 0]})
        v = to_date_avg(d)
        self.assertAlmostEqual(v[0], 15.0)  # 4 games of preseason (10) + 4 games at 20
        self.assertAlmostEqual(v[1], 9.0)   # no games yet: preseason half-PPR

    def test_walk_ons_join_once_they_have_played(self):
        from fdl_proj.weekly import walk_ons
        pre = pd.DataFrame({"gsis_id": ["a"], "sleeper_id": ["1"], "full_name": ["A"], "position": ["WR"], "team": ["X"], "season": [2025]})
        cur = pd.DataFrame({"gsis_id": ["a", "b", "c"], "name": ["A", "B", "C"], "position": ["WR", "RB", "K"], "team": ["X", "Y", "Z"],
                            "week": [1, 2, 2]})
        w = walk_ons(pre, cur, 2025)
        self.assertEqual(list(w["gsis_id"]), ["b"])  # not the projected player, not a kicker
        self.assertEqual(float(w["walk_on"].iat[0]), 1.0)

    def test_qb_out_flags_teammates(self):
        from fdl_proj.weekly import add_qb_out
        d = pd.DataFrame({"season": 2025, "week": 3, "team": ["X", "X", "X", "Y"], "position": ["QB", "QB", "WR", "WR"],
                          "l3_att": [35, 3, 0, 0], "inj": [3, 0, 0, 0]})
        q = add_qb_out(d)
        self.assertEqual(list(q["qb_out"]), [1.0, 1.0, 1.0, 0.0])


class Inactives(unittest.TestCase):
    def test_ruled_out_players_drop_to_the_bottom(self):
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
        from apply_inactives import apply
        doc = {"week": {"week": 14, "rankings": {
            "QB": [{"gsis_id": "a", "xpts": 20.0, "play": 1.0, "injury": None},
                   {"gsis_id": "b", "xpts": 18.0, "play": 0.9, "injury": "Questionable"},
                   {"gsis_id": "c", "xpts": 10.0, "play": 1.0, "injury": None}],
            "RB": [], "WR": [], "TE": []}}}
        n = apply(doc, {"a": "Out", "b": "Questionable"}, "2026-12-06T16:40:00+00:00")
        qb = doc["week"]["rankings"]["QB"]
        self.assertEqual(n, 1)
        self.assertEqual([p["gsis_id"] for p in qb], ["b", "c", "a"])  # questionable players keep our number
        self.assertEqual((qb[2]["xpts"], qb[2]["play"], qb[2]["injury"]), (0.0, 0.0, "Out"))
        self.assertEqual(doc["week"]["rankings"]["inactives_checked_at"], "2026-12-06T16:40:00+00:00")

    def test_no_rankings_no_change(self):
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
        from apply_inactives import apply
        self.assertEqual(apply({"week": None}, {"a": "Out"}, "x"), 0)


class TeamFirst(unittest.TestCase):
    def test_fp_share_known_before_the_week_even_if_he_sits(self):
        from fdl_proj.teamctx import team_fp_shares
        wp = pd.DataFrame({"season": 2026, "week": [1, 1, 2, 3, 3], "team": "KC", "gsis_id": ["a", "b", "b", "a", "b"],
                           "half": [10.0, 30.0, 20.0, 5.0, 15.0]})
        s = team_fp_shares(wp).set_index(["gsis_id", "week"])["fp_share"]
        self.assertTrue(np.isnan(s[("a", 1)]))  # nothing played yet
        self.assertAlmostEqual(s[("a", 2)], 10 / 40)  # from week 1 only
        self.assertAlmostEqual(s[("a", 3)], 10 / 40)  # sat out week 2: carried forward, not missing
        self.assertAlmostEqual(s[("a", 4)], 15 / 60)  # weeks 1 and 3
