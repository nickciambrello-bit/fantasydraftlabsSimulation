"""Hand-check of report numbers against the sources (step 2). Compares what the report saved for week 17 (built from
games through week 16) with the raw source files and with Sleeper's own stats, a separate provider.

    FDL_CACHE=/tmp/fdlcache python research/weekly-report/handcheck.py /tmp/wr/week-17.json 2026 16
"""
import json
import os
import sys
import urllib.request

import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "packages", "projections"))
from fdl_proj.report_data import BASE, PRESETS, Inputs, points  # noqa: E402

report = json.load(open(sys.argv[1]))
season, wk = int(sys.argv[2]), int(sys.argv[3])
cache = os.environ.get("FDL_CACHE", "/tmp/fdlcache")
path = os.path.join(cache, f"sleeper_stats_{season}_{wk}.json")
if not os.path.exists(path):
    with urllib.request.urlopen(f"https://api.sleeper.app/v1/stats/nfl/regular/{season}/{wk}", timeout=60) as r:
        open(path, "wb").write(r.read())
slp = json.load(open(path))
usage = {u["player_id"]: u for u in report["player_usage"]}
inp = Inputs(season)
nv = pd.read_parquet(os.path.join(cache, f"stats_week_{season}.parquet"))
nv = nv[(nv.week == wk)]
snaps = pd.read_parquet(os.path.join(cache, f"snaps_{season}.parquet"))
snaps = snaps[snaps.week == wk]
ep = pd.read_parquet(os.path.join(cache, f"ep_weekly_{season}.parquet"))
ep = ep[ep.week == wk]
ids = inp.sleeper_ids()
contact = inp.contact(season)
contact = contact[contact.week == wk]
rows = []


def add(what, who, ours, source, source_name, tol=0.011):
    same = ours is not None and source is not None and abs(float(ours) - float(source)) <= tol + 0.001 * abs(float(source))
    rows.append({"check": what, "player/team": who, "ours": ours, "source": source, "source_name": source_name, "match": same})


# pick the 6 top-scoring skill players of the week that are in the report
top = nv[nv.position.isin(["QB", "RB", "WR", "TE"])].sort_values("fantasy_points_ppr", ascending=False)
picked = [r for r in top.itertuples() if ids.get(r.player_id) in usage and usage[ids[r.player_id]]["last_game"]["weeks"] == [wk]][:6]
for r in picked:
    sid = ids[r.player_id]
    lg = usage[sid]["last_game"]
    s = slp.get(sid, {})
    add("target share (last game)", r.player_display_name, lg["target_share"], round(r.target_share, 3) if r.target_share == r.target_share else None, "nflverse target_share")
    add("snap share (last game)", r.player_display_name, lg["snap_pct"], round(s["off_snp"] / s["tm_off_snp"], 2) if s.get("tm_off_snp") else None, "Sleeper off_snp / tm_off_snp")
    add("half-PPR points (last game)", r.player_display_name, lg["pts_pg_half"], s.get("pts_half_ppr"), "Sleeper pts_half_ppr")
    add("red-zone targets (last game)", r.player_display_name, lg["rz_targets"], s.get("rec_rz_tgt", 0), "Sleeper rec_rz_tgt")
    add("red-zone carries (last game)", r.player_display_name, lg["rz_carries"], s.get("rush_rz_att", 0), "Sleeper rush_rz_att")
    e = ep[ep.player_id == r.player_id]
    if len(e) and "expected_components" in lg:
        xc = lg["expected_components"]
        nflverse_style = {**PRESETS["ppr"], "pass_int": -2}  # ffopportunity scores PPR with -2 per interception
        add("expected PPR points (last game)", r.player_display_name, round(points(xc, nflverse_style, r.position), 2),
            round(float(e.total_fantasy_points_exp.sum()), 2), "ffopportunity total_fantasy_points_exp", tol=0.05)
    adv = contact[contact.gsis_id == r.player_id]
    if lg.get("yac_per_carry") is not None and len(adv):
        add("yards after contact (last game)", r.player_display_name, round(lg["yac_per_carry"] * lg["carries_pg"]), float(adv.yac.sum()), "Pro Football Reference (nflverse advstats)")
    if lg.get("yac_per_carry") is not None and s.get("rush_att"):
        add("yards after contact per carry (last game)", r.player_display_name, lg["yac_per_carry"], round(s.get("rush_yac", 0) / s["rush_att"], 2), "Sleeper rush_yac / rush_att")

# defense: raw points allowed in that week vs Sleeper's team "fan_pts_allow_*" (PPR)
ranks = [x for x in report["defense_ranks"] if x["scoring"] == "ppr" and x["split"] in ("WR", "TE", "RB", "QB")]
pf = inp.stats(season)
for d in ("CIN", "DET", "KC"):
    for pos in ("WR", "TE"):
        g = pf[(pf.week == wk) & (pf.opp == d) & (pf.position == pos)]
        ours = round(float(points(g, PRESETS["ppr"], g.position).sum()), 2)
        s = slp.get(d, {})
        add(f"PPR points allowed to {pos} (week {wk})", d, ours, s.get(f"fan_pts_allow_{pos.lower()}"), f"Sleeper {d} fan_pts_allow_{pos.lower()}")

# game environment: implied points recomputed by hand from the schedule line
g = pd.read_csv(os.path.join(cache, "games.csv"))
for e in report["game_environment"][:3]:
    row = g[g.game_id == e["game_id"]].iloc[0]
    hand = (row.total_line + row.spread_line) / 2
    add("home implied points", f"{e['home']} ({e['game_id']})", e["teams"][e["home"]]["implied"], round(hand, 1), "games.csv (total + spread) / 2")

df = pd.DataFrame(rows)
print(df.to_markdown(index=False) if hasattr(df, "to_markdown") else df.to_string())
print(f"\n{int(df.match.sum())} of {len(df)} match")
