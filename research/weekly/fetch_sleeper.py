"""Downloads Sleeper's stored weekly projections (QB/RB/WR/TE) for 2021 through this week, to a local CSV.

  python research/weekly/fetch_sleeper.py OUT.csv

Raw Sleeper numbers are for local research only: never commit the output (see README.md).
"""
import json, urllib.request, sys, os, time
import pandas as pd
def get(u):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "fdl-research"}), timeout=60) as r:
                return json.load(r)
        except Exception as e:
            time.sleep(2*(i+1)); err=e
    raise err
K=["pass_yd","pass_td","pass_int","rush_yd","rush_td","rec","rec_yd","rec_td","fum_lost","pass_2pt","rush_2pt","rec_2pt","rec_tgt","rush_att","pass_att","gp","pts_half_ppr"]
out=[]
for season in range(2021, 2027):
    for week in range(1, 19):
        if season==2026 and week>13: break
        rows=get(f"https://api.sleeper.app/projections/nfl/{season}/{week}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE")
        for r in rows:
            st=r.get("stats") or {}
            if not st.get("pts_half_ppr"): continue
            pl=r.get("player") or {}
            d={"season":season,"week":week,"sleeper_id":str(r["player_id"]),"pos":pl.get("position"),"name":f"{pl.get('first_name','')} {pl.get('last_name','')}","team":r.get("team"),"opp":r.get("opponent"),"lm":r.get("last_modified"),"date":r.get("date")}
            for k in K: d["s_"+k]=st.get(k,0) or 0
            out.append(d)
        print(season,week,len(rows),file=sys.stderr)
pd.DataFrame(out).to_csv(sys.argv[1],index=False)
