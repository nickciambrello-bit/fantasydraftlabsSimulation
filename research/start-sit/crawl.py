"""Crawl real Sleeper leagues' weekly matchups + Sleeper's weekly projections for the
start/sit backtest (research only; see docs/backtests/start-sit-strategy.md).

  python3 research/start-sit/crawl.py 2025 400

Writes research/start-sit/data/{season}.json.gz (anonymised: no league/user ids or names).
"""
import gzip, json, sys, time, urllib.request, random
from concurrent.futures import ThreadPoolExecutor

API = "https://api.sleeper.app/v1"
SEED_LEAGUES = {y: "1235663542716223488" for y in (2021, 2022, 2023, 2024, 2025)}
POS = ["QB", "RB", "WR", "TE", "K", "DEF"]


def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return json.load(r)
        except Exception:
            time.sleep(1.5 * (i + 1))
    return None


def league_ok(L):
    s = L.get("settings") or {}
    rp = L.get("roster_positions") or []
    return (
        L.get("status") == "complete"
        and 8 <= (L.get("total_rosters") or 0) <= 14
        and not s.get("best_ball")
        and "SUPER_FLEX" not in rp and rp.count("QB") == 1
        and any(p == "BN" for p in rp)
    )


def main():
    season = int(sys.argv[1])
    want = int(sys.argv[2]) if len(sys.argv) > 2 else 300
    random.seed(season)
    seed = SEED_LEAGUES[season]
    seen_users, seen_leagues, good = set(), set(), []
    queue = [u["user_id"] for u in get(f"{API}/league/{seed}/users") or []]
    while queue and len(good) < want:
        batch, queue = queue[:20], queue[20:]
        with ThreadPoolExecutor(8) as ex:
            results = list(ex.map(lambda u: get(f"{API}/user/{u}/leagues/nfl/{season}") or [], [u for u in batch if u not in seen_users]))
        seen_users.update(batch)
        fresh = []
        for leagues in results:
            for L in leagues:
                lid = L["league_id"]
                if lid in seen_leagues:
                    continue
                seen_leagues.add(lid)
                if league_ok(L):
                    good.append(L)
                fresh.append(lid)
        if len(seen_leagues) < 6000:
            with ThreadPoolExecutor(16) as ex:
                for us in ex.map(lambda lid: get(f"{API}/league/{lid}/users") or [], fresh[:120]):
                    queue.extend(u["user_id"] for u in us if u["user_id"] not in seen_users)
        random.shuffle(queue)
        print(f"users {len(seen_users)} leagues {len(seen_leagues)} good {len(good)}", flush=True)
    good = good[:want]

    out_leagues = []
    def fetch(L):
        s = L.get("settings") or {}
        last = (s.get("playoff_week_start") or 15) - 1
        weeks = []
        for w in range(1, last + 1):
            m = get(f"{API}/league/{L['league_id']}/matchups/{w}") or []
            weeks.append([
                {"r": x["roster_id"], "m": x.get("matchup_id"), "pts": x.get("points"), "players": x.get("players") or [],
                 "starters": [p for p in (x.get("starters") or []) if p and p != "0"], "pp": {k: v for k, v in (x.get("players_points") or {}).items()}}
                for x in m
            ])
        return {"scoring": L.get("scoring_settings") or {}, "slots": L.get("roster_positions") or [], "weeks": weeks}
    with ThreadPoolExecutor(8) as ex:
        out_leagues = list(ex.map(fetch, good))

    proj = {}
    q = "&".join(f"position[]={p}" for p in POS)
    for w in range(1, 18):
        rows = get(f"https://api.sleeper.app/projections/nfl/{season}/{w}?season_type=regular&{q}") or []
        proj[w] = {r["player_id"]: {"pos": (r.get("player") or {}).get("position"), "s": r.get("stats") or {}, "t": r.get("team"), "o": r.get("opponent")} for r in rows}
        print("projections week", w, len(rows), flush=True)
    with gzip.open(f"research/start-sit/data/{season}.json.gz", "wt") as f:
        json.dump({"season": season, "leagues": out_leagues, "projections": proj}, f)
    print("leagues", len(out_leagues))


if __name__ == "__main__":
    main()
