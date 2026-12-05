"""Downloads ESPN's stored projections (weekly + preseason season totals) and its draft ranks/ADP fields.

  python research/benchmark/fetch_espn.py OUT_DIR [first_season last_season]

Writes OUT_DIR/espn-weekly.csv (season, week, espn_id, name, pos, raw stat line, half-PPR points)
and OUT_DIR/espn-season.csv (preseason season projection, rank fields, ADP field).
Raw ESPN numbers are for local research only: never commit the output (see README.md).
Needs lm-api-reads.fantasy.espn.com reachable.
"""
import json, os, sys, time, urllib.request
import pandas as pd

URL = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/{y}/segments/0/leaguedefaults/3?view=kona_player_info"
FILTER = json.dumps({"players": {"limit": 5000, "filterSlotIds": {"value": [0, 2, 4, 6]},
                                 "sortPercOwned": {"sortPriority": 1, "sortAsc": False}}})
POS = {1: "QB", 2: "RB", 3: "WR", 4: "TE"}
# ESPN stat ids -> our names
SID = {"3": "pass_yd", "4": "pass_td", "20": "pass_int", "24": "rush_yd", "25": "rush_td", "42": "rec_yd",
       "43": "rec_td", "53": "rec", "72": "fum_lost", "19": "pass_2pt", "26": "rush_2pt", "44": "rec_2pt"}


def half(st: dict) -> float:
    """Half-PPR, same rules as research/weekly/compare.py sleeper_half (4-pt pass TD, -2 INT/fumble lost, no 2-pt)."""
    g = lambda k: float(st.get(k, 0) or 0)
    return (0.04 * g("pass_yd") + 4 * g("pass_td") - 2 * g("pass_int") + 0.1 * g("rush_yd") + 6 * g("rush_td")
            + 0.1 * g("rec_yd") + 6 * g("rec_td") - 2 * g("fum_lost") + 0.5 * g("rec"))


def get(y):
    req = urllib.request.Request(URL.format(y=y), headers={"User-Agent": "fdl-research", "X-Fantasy-Filter": FILTER})
    for i in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(3 * (i + 1))
    raise err


def main():
    out = sys.argv[1]
    first, last = (int(sys.argv[2]), int(sys.argv[3])) if len(sys.argv) > 3 else (2019, 2026)
    os.makedirs(out, exist_ok=True)
    wk, ss = [], []
    for y in range(first, last + 1):
        d = get(y)
        for p in d.get("players", []):
            pl = p.get("player") or {}
            pos = POS.get(pl.get("defaultPositionId"))
            if not pos:
                continue
            base = {"season": y, "espn_id": str(pl["id"]), "name": pl.get("fullName"), "pos": pos}
            ranks = pl.get("draftRanksByRankType") or {}
            srow = dict(base, rank_ppr=(ranks.get("PPR") or {}).get("rank"), rank_std=(ranks.get("STANDARD") or {}).get("rank"),
                        adp_field=(pl.get("ownership") or {}).get("averageDraftPosition"), season_proj=None)
            for s in pl.get("stats") or []:
                if s.get("seasonId") != y or s.get("statSourceId") != 1:
                    continue
                st = {SID[k]: v for k, v in (s.get("stats") or {}).items() if k in SID}
                if s.get("statSplitTypeId") == 1 and s.get("scoringPeriodId", 0) > 0 and s.get("stats"):
                    wk.append(dict(base, week=s["scoringPeriodId"], espn=half(st), espn_ppr_applied=s.get("appliedTotal"), **st))
                elif s.get("statSplitTypeId") == 0 and s.get("stats"):
                    srow["season_proj"] = half(st)
                    srow.update({"s_" + k: v for k, v in st.items()})
            ss.append(srow)
        print(y, len(d.get("players", [])), file=sys.stderr, flush=True)
    pd.DataFrame(wk).to_csv(os.path.join(out, "espn-weekly.csv"), index=False)
    pd.DataFrame(ss).to_csv(os.path.join(out, "espn-season.csv"), index=False)


if __name__ == "__main__":
    main()
