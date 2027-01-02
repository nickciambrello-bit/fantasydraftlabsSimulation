"""Downloads Sleeper's stored weekly projections and actual stats (every position, with team and
opponent) for 2021-2025 to a local CSV, for measuring how teammates' and opponents' scores move
together. Research only: Sleeper's raw numbers stay on this machine (never commit the output).

  python3 research/linked-players/fetch.py OUT.csv
"""
import csv, json, sys, time, urllib.request

POS = ["QB", "RB", "WR", "TE", "K", "DEF"]
Q = "&".join(f"position[]={p}" for p in POS)


def get(u):
    for i in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "fdl-research"}), timeout=60) as r:
                return json.load(r)
        except Exception as e:
            err = e
            time.sleep(2 * (i + 1))
    raise err


with open(sys.argv[1], "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["season", "week", "id", "pos", "team", "opp", "proj", "actual"])
    for season in range(2021, 2026):
        for week in range(1, 19):
            proj = get(f"https://api.sleeper.app/projections/nfl/{season}/{week}?season_type=regular&{Q}")
            stats = get(f"https://api.sleeper.app/stats/nfl/{season}/{week}?season_type=regular&{Q}")
            actual = {str(r["player_id"]): (r.get("stats") or {}).get("pts_half_ppr") for r in stats}
            n = 0
            for r in proj:
                st = r.get("stats") or {}
                p = st.get("pts_half_ppr")
                pos = (r.get("player") or {}).get("position")
                if not p or p < 1 or pos not in POS or not r.get("team") or not r.get("opponent"):
                    continue
                pid = str(r["player_id"])
                w.writerow([season, week, pid, pos, r["team"], r["opponent"], round(p, 2), round(actual.get(pid) or 0, 2)])
                n += 1
            print(season, week, n, file=sys.stderr, flush=True)
