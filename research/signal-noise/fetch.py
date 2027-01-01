"""Downloads Sleeper's weekly stat lines and stored weekly projections (QB/RB/WR/TE), 2021 through 2026, to local CSVs.

  python research/signal-noise/fetch.py OUT_DIR

Raw Sleeper numbers are for local research only: never commit the output.
"""
import json, os, sys, time, urllib.request
import pandas as pd

def get(u):
    err = None
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "fdl-research"}), timeout=60) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(2 * (i + 1))
    raise err

K = ["pass_att", "pass_yd", "pass_td", "pass_int", "rush_att", "rush_yd", "rush_td", "rec_tgt", "rec", "rec_yd", "rec_td",
     "fum_lost", "pass_2pt", "rush_2pt", "rec_2pt", "gp", "off_snp", "tm_off_snp", "pts_half_ppr"]
POS = "&".join(f"position[]={p}" for p in ["QB", "RB", "WR", "TE"])
out = sys.argv[1]
for kind in ["stats", "projections"]:
    rows = []
    for season in range(2021, 2027):
        for week in range(1, 19):
            data = get(f"https://api.sleeper.app/{kind}/nfl/{season}/{week}?season_type=regular&{POS}")
            for r in data:
                st = r.get("stats") or {}
                pl = r.get("player") or {}
                if kind == "stats" and not st.get("gp"):
                    continue
                if kind == "projections" and not st.get("pts_half_ppr"):
                    continue
                d = {"season": season, "week": week, "id": str(r["player_id"]), "pos": pl.get("position"),
                     "name": f"{pl.get('first_name', '')} {pl.get('last_name', '')}", "team": r.get("team")}
                for k in K:
                    d[k] = st.get(k, 0) or 0
                rows.append(d)
            print(kind, season, week, len(data), file=sys.stderr)
    pd.DataFrame(rows).to_csv(os.path.join(out, f"{kind}.csv"), index=False)
