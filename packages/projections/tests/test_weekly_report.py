"""Offline tests for the Weekly Matchup Report shared layer (no downloads)."""
import os
import sys
import unittest

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fdl_proj import report as R  # noqa: E402
from fdl_proj.report_data import COMP_KEYS, PRESETS, points  # noqa: E402
from fdl_proj.supa import plan_versions, to_record  # noqa: E402

TEAMS = ["AAA", "BBB", "CCC", "DDD"]


def synthetic(weeks=8, seed=1, strong="AAA", soft_defense="DDD"):
    """Four teams playing a round robin. `strong` offense scores more; `soft_defense` gives up more to WRs."""
    rng = np.random.default_rng(seed)
    pairs = [("AAA", "BBB", "CCC", "DDD"), ("AAA", "CCC", "BBB", "DDD"), ("AAA", "DDD", "BBB", "CCC")]
    rows = []
    for w in range(1, weeks + 1):
        a, b, c, d = pairs[(w - 1) % 3]
        for team, opp in ((a, b), (b, a), (c, d), (d, c)):
            for pos, sid in (("QB", f"{team}-qb"), ("RB", f"{team}-rb"), ("WR", f"{team}-wr"), ("TE", f"{team}-te")):
                boost = (1.3 if team == strong else 1.0) * (1.5 if (opp == soft_defense and pos == "WR") else 1.0)
                r = {k: 0.0 for k in COMP_KEYS}
                if pos == "QB":
                    r.update(pass_yd=250 * boost + rng.normal(0, 20), pass_td=2, pass_int=1, rush_yd=20)
                elif pos == "RB":
                    r.update(rush_yd=70 * boost, rush_td=1, rec=3, rec_yd=20)
                else:
                    r.update(rec=5 * boost, rec_yd=60 * boost + rng.normal(0, 5), rec_td=0.5)
                r.update(gsis_id=sid, sleeper_id=sid, name=sid, position=pos, season=2026, week=w, team=team, opp=opp,
                         targets=8 if pos in ("WR", "TE") else 3 if pos == "RB" else 0,
                         carries=15 if pos == "RB" else 3 if pos == "QB" else 0, attempts=30 if pos == "QB" else 0,
                         air_yards=50, snap_pct=0.8, rz_tgt=1, rz_car=1, i10_tgt=0, i10_car=0, ybc=0, yac=0)
                for k in COMP_KEYS:
                    r[f"x_{k}"] = r[k] * 0.9
                rows.append(r)
    return pd.DataFrame(rows)


class Scoring(unittest.TestCase):
    def test_interception_is_minus_one_like_sleeper(self):
        self.assertAlmostEqual(points({"pass_yd": 250, "pass_td": 2, "pass_int": 1}, PRESETS["half"], "QB"), 10 + 8 - 1)

    def test_reception_scoring_and_te_premium(self):
        line = {"rec": 5, "rec_yd": 50, "rec_td": 1}
        self.assertAlmostEqual(points(line, PRESETS["std"], "TE"), 11)
        self.assertAlmostEqual(points(line, PRESETS["ppr"], "TE"), 16)
        self.assertAlmostEqual(points(line, {**PRESETS["ppr"], "bonus_rec_te": 0.5}, "TE"), 18.5)
        self.assertAlmostEqual(points(line, {**PRESETS["ppr"], "bonus_rec_te": 0.5}, "WR"), 16)

    def test_dataframe_matches_dict(self):
        pf = synthetic(3)
        vec = points(pf, PRESETS["half"], pf.position)
        one = [points({k: r[k] for k in COMP_KEYS}, PRESETS["half"], r["position"]) for _, r in pf.iterrows()]
        self.assertTrue(np.allclose(vec.to_numpy(), one))


class DefenseRanks(unittest.TestCase):
    def setUp(self):
        self.pf = synthetic(9)
        self.og = R.offense_games(self.pf)

    def test_soft_defense_ranks_first_vs_wr(self):
        rows = R.defense_ranks(self.og, None, 2026, 10, TEAMS)
        wr = {r["defense"]: r for r in rows if r["split"] == "WR" and r["scoring"] == "half"}
        self.assertEqual(wr["DDD"]["rank"], 1)
        self.assertEqual(sorted(r["rank"] for r in wr.values()), [1, 2, 3, 4])

    def test_adjusts_for_offenses_faced(self):
        # BBB, CCC and DDD each face the strong AAA offense equally, so raw and adjusted agree on order;
        # AAA never faces itself, so its RAW allowed is lowest but adjusted should not punish it.
        rows = R.defense_ranks(self.og, None, 2026, 10, TEAMS)
        qb = {r["defense"]: r for r in rows if r["split"] == "QB" and r["scoring"] == "half"}
        self.assertLess(qb["AAA"]["allowed_pts"], qb["BBB"]["allowed_pts"])  # raw: AAA looks stingy
        self.assertLess(abs(qb["AAA"]["adj_vs_avg"]), 1.0)  # adjusted: roughly average

    def test_no_future_leak(self):
        a = R.defense_ranks(self.og, None, 2026, 6, TEAMS)
        og2 = self.og.copy()
        og2.loc[og2.week >= 6, "rec_yd"] += 500  # change results from week 6 on
        b = R.defense_ranks(og2, None, 2026, 6, TEAMS)
        self.assertEqual([r["adj_pts"] for r in a], [r["adj_pts"] for r in b])

    def test_week_one_uses_last_season_and_flags_small_sample(self):
        rows = R.defense_ranks(self.og, self.og, 2026, 1, TEAMS)
        self.assertTrue(all(r["small_sample"] and r["games"] == 0 for r in rows))
        self.assertTrue(all(r["prior_weight"] == 1.0 for r in rows))

    def test_custom_scoring_rescores_components(self):
        rows = R.defense_ranks(self.og, None, 2026, 10, TEAMS)
        custom = R.custom_rank(rows, PRESETS["ppr"])
        ppr = {(r["defense"], r["split"]): r for r in rows if r["scoring"] == "ppr"}
        for key, (pts, rank) in custom.items():
            self.assertAlmostEqual(pts, ppr[key]["adj_pts"], places=1)
            self.assertEqual(rank, ppr[key]["rank"])


class Usage(unittest.TestCase):
    def test_windows_and_expected(self):
        pf = synthetic(8)
        u = {r["player_id"]: r for r in R.player_usage(pf, 2026, 9, {})}
        wr = u["AAA-wr"]
        self.assertEqual(wr["season_to_date"]["games"], 8)
        self.assertEqual(wr["last3"]["games"], 3)
        self.assertEqual(wr["last_game"]["weeks"], [8])
        self.assertAlmostEqual(wr["season_to_date"]["target_share"], 8 / 19, places=3)
        self.assertGreater(wr["season_to_date"]["over_expected_pg_half"], 0)  # synthetic expected = 90% of actual

    def test_no_games_before_week_one(self):
        self.assertEqual(R.player_usage(synthetic(3), 2026, 1, {}), [])


class Environment(unittest.TestCase):
    def test_implied_points(self):
        sched = pd.DataFrame([{"game_id": "2026_05_AAA_BBB", "season": 2026, "week": 5, "gameday": "2026-10-04",
                               "weekday": "Sunday", "gametime": "13:00", "away_team": "AAA", "home_team": "BBB",
                               "away_score": np.nan, "home_score": np.nan, "spread_line": 3.0, "total_line": 47.0}])
        g = R.game_environment(sched, 2026, 5)[0]
        self.assertEqual(g["teams"]["BBB"]["implied"], 25.0)  # home favored by 3
        self.assertEqual(g["teams"]["AAA"]["implied"], 22.0)
        self.assertTrue(g["kickoff_et"].startswith("2026-10-04T13:00:00-04:00"))


class Versions(unittest.TestCase):
    def test_same_content_writes_nothing_and_change_bumps_version(self):
        rows = R.defense_ranks(R.offense_games(synthetic(6)), None, 2026, 7, TEAMS)
        recs = [to_record("defense_ranks", r) for r in rows]
        first = plan_versions("defense_ranks", recs, {})
        self.assertEqual(len(first), len(rows))
        self.assertTrue(all(r["version"] == 1 for r in first))
        latest = {(str(r["season"]), str(r["week"]), r["defense"], r["split"], r["scoring"]): (1, r["content_hash"]) for r in first}
        self.assertEqual(plan_versions("defense_ranks", recs, latest), [])  # safe to run twice
        changed = dict(rows[0], adj_pts=99.0)
        again = plan_versions("defense_ranks", [to_record("defense_ranks", changed)], latest)
        self.assertEqual(again[0]["version"], 2)

    def test_timestamp_alone_is_not_a_change(self):
        row = dict(R.defense_ranks(R.offense_games(synthetic(6)), None, 2026, 7, TEAMS)[0])
        a = R.content_hash({**row, "data_as_of": "2027-01-01"})
        b = R.content_hash({**row, "data_as_of": "2027-01-02"})
        self.assertEqual(a, b)


class Notes(unittest.TestCase):
    def test_every_number_in_a_note_is_in_its_facts(self):
        pf = synthetic(8)
        og = R.offense_games(pf)
        sched = pd.DataFrame([{"game_id": f"2026_09_{a}_{h}", "season": 2026, "week": 9, "gameday": "2026-11-08",
                               "weekday": "Sunday", "gametime": "13:00", "away_team": a, "home_team": h,
                               "away_score": np.nan, "home_score": np.nan, "spread_line": 2.5, "total_line": 44.5}
                              for a, h in (("AAA", "BBB"), ("CCC", "DDD"))])
        out = R.build_week(pf, og, None, sched, 2026, 9, {}, "2027-01-01T00:00:00+00:00")
        import re
        for note in out["report_notes"]:
            for it in note["items"]:
                facts_txt = str(it["facts"])
                for num in re.findall(r"\d+\.\d+", it["text"]):
                    self.assertTrue(any(abs(float(num) - abs(float(f))) < 0.051 for f in re.findall(r"-?\d+\.?\d*", facts_txt)),
                                    f"{num} in '{it['text']}' is not in its facts")


if __name__ == "__main__":
    unittest.main()
