"""Research crawl (no app code uses this): many real Sleeper leagues' drafts
plus each season's preseason ADP, week 1-3 projections and weekly points.

Runs in GitHub Actions (the research sandbox can't reach Sleeper). Starts from
JandO's members and walks out through the leagues they and their leaguemates
play in. Polite to Sleeper: one connection pool, at most ~8 calls a second
(Sleeper asks for under 1000 a minute). Non-commercial research use.

Privacy: the repo is public, so nothing identifying is written out. No user
ids, usernames, league ids or league names; leagues are numbered 0..n.

  python research/many-leagues/crawl.py OUT_DIR
"""
import gzip, json, os, random, sys, threading, time, urllib.request
from collections import deque
from concurrent.futures import ThreadPoolExecutor

OUT = sys.argv[1]
SEASONS = [int(x) for x in os.environ.get("SEASONS", "2019,2020,2021,2022,2023,2024,2025").split(",")]
TARGET = int(os.environ.get("TARGET_PER_SEASON", "1200"))
MAX_MIN = float(os.environ.get("MAX_MINUTES", "150"))
RATE = float(os.environ.get("RATE_PER_SEC", "8"))
START_LEAGUE = os.environ.get("JANDO_LEAGUE", "1235663542716223488")  # JandO 2025
POS = ["QB", "RB", "WR", "TE", "K", "DEF"]
T0 = time.time()
calls = 0
_lock = threading.Lock()
_next = [time.time()]


def get(url):
    global calls
    for attempt in range(4):
        with _lock:
            now = time.time()
            wait = _next[0] - now
            _next[0] = max(now, _next[0]) + 1.0 / RATE
            calls += 1
        if wait > 0:
            time.sleep(wait)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "research-crawl"}), timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 429:
                time.sleep(30)
            time.sleep(2 * (attempt + 1))
        except Exception:
            time.sleep(2 * (attempt + 1))
    return None


def minutes():
    return (time.time() - T0) / 60


# ---------- season player data ----------
KEEP_STATS = ("pts_std", "rec", "pass_td", "gp")


def season_players(season):
    q = "&".join(f"position[]={p}" for p in POS)
    out = {}

    def ensure(r):
        pid = r["player_id"]
        if pid not in out:
            pl = r.get("player") or {}
            out[pid] = {"pos": pl.get("position") or "", "team": r.get("team"), "yrs": pl.get("years_exp"),
                        "name": (f"{r.get('team')} D/ST" if pl.get("position") == "DEF" else f"{pl.get('first_name','')} {pl.get('last_name','')}".strip()),
                        "adp": {}, "w13": [0.0, 0.0, 0.0], "wk": [[0, 0, 0] for _ in range(18)]}
        return out[pid]

    for r in get(f"https://api.sleeper.com/projections/nfl/{season}?season_type=regular&{q}") or []:
        st = r.get("stats") or {}
        adp = {k: v for k, v in st.items() if k.startswith("adp") and isinstance(v, (int, float)) and v < 999 and "idp" not in k}
        if adp:
            ensure(r)["adp"] = adp
    for w in (1, 2, 3):
        for r in get(f"https://api.sleeper.com/projections/nfl/{season}/{w}?season_type=regular&{q}") or []:
            st = r.get("stats") or {}
            if st:
                p = ensure(r)
                p["w13"] = [round(p["w13"][0] + st.get("pts_std", 0) / 3, 2), round(p["w13"][1] + st.get("rec", 0) / 3, 2), round(p["w13"][2] + st.get("pass_td", 0) / 3, 2)]
    for w in range(1, 19):
        for r in get(f"https://api.sleeper.com/stats/nfl/{season}/{w}?season_type=regular&{q}") or []:
            st = r.get("stats") or {}
            if st and (st.get("gp") or st.get("pts_std")):
                ensure(r)["wk"][w - 1] = [round(st.get("pts_std", 0), 2), st.get("rec", 0), st.get("pass_td", 0)]
    return {k: v for k, v in out.items() if v["adp"] or any(x[0] for x in v["wk"]) or any(v["w13"])}


# ---------- league crawl ----------
def scoring_ok(sc):
    """Standard-ish scoring we can rebuild from pts_std + rec + pass_td: no TE premium, normal yardage."""
    if not sc:
        return False
    if sc.get("bonus_rec_te", 0) or sc.get("bonus_rec_rb", 0) or sc.get("bonus_rec_wr", 0):
        return False
    if abs(sc.get("rec_yd", 0.1) - 0.1) > 1e-9 or abs(sc.get("rush_yd", 0.1) - 0.1) > 1e-9:
        return False
    if abs(sc.get("pass_yd", 0.04) - 0.04) > 1e-9:
        return False
    return sc.get("rec", 0) in (0, 0.5, 1) and sc.get("pass_td", 4) in (4, 6)


def league_ok(L):
    st = L.get("settings") or {}
    rp = L.get("roster_positions") or []
    if L.get("status") not in ("complete", "post_season") or not L.get("draft_id"):
        return False
    if L.get("total_rosters") not in (8, 10, 12, 14):
        return False
    if st.get("type", 0) == 2:  # dynasty
        return False
    if any(x.startswith("DL") or x in ("LB", "DB", "IDP_FLEX", "DE", "DT", "CB", "S") for x in rp):
        return False
    if rp.count("QB") + rp.count("SUPER_FLEX") > 2:
        return False
    return scoring_ok(L.get("scoring_settings"))


def main():
    os.makedirs(OUT, exist_ok=True)
    seen_users, seen_leagues = set(), set()
    users = deque()
    accepted = {s: [] for s in SEASONS}
    start = get(f"https://api.sleeper.app/v1/league/{START_LEAGUE}/users") or []
    for u in start:
        users.append(u["user_id"]); seen_users.add(u["user_id"])
    expand_budget = [0]

    def scan_user(uid):
        found = []
        for s in SEASONS:
            if len(accepted[s]) >= TARGET:
                continue
            for L in get(f"https://api.sleeper.app/v1/user/{uid}/leagues/nfl/{s}") or []:
                found.append((s, L))
        return found

    def league_users(lid):
        return [u["user_id"] for u in (get(f"https://api.sleeper.app/v1/league/{lid}/users") or [])]

    with ThreadPoolExecutor(8) as ex:
        while users and minutes() < MAX_MIN * 0.55 and any(len(v) < TARGET for v in accepted.values()):
            batch = [users.popleft() for _ in range(min(16, len(users)))]
            new_leagues = []
            for res in ex.map(scan_user, batch):
                for s, L in res:
                    lid = L["league_id"]
                    if lid in seen_leagues:
                        continue
                    seen_leagues.add(lid)
                    new_leagues.append(lid)
                    if league_ok(L) and len(accepted[s]) < TARGET:
                        accepted[s].append(L)
            # keep the frontier going: users of a few new leagues
            if len(users) < 400:
                random.shuffle(new_leagues)
                for us in ex.map(league_users, new_leagues[:12]):
                    for u in us:
                        if u not in seen_users:
                            seen_users.add(u); users.append(u)
            print(f"{minutes():5.1f}m calls {calls} users {len(seen_users)} queue {len(users)} leagues {len(seen_leagues)} accepted",
                  {s: len(v) for s, v in accepted.items()}, flush=True)

    def fetch_draft(L):
        d = get(f"https://api.sleeper.app/v1/draft/{L['draft_id']}")
        if not d or d.get("status") != "complete" or d.get("type") != "snake":
            return None
        picks = get(f"https://api.sleeper.app/v1/draft/{L['draft_id']}/picks") or []
        n = L["total_rosters"]
        if len(picks) < n * 8:
            return None
        picks.sort(key=lambda p: p["pick_no"])
        st = L.get("settings") or {}
        sc = L["scoring_settings"]
        return {
            "season": int(L["season"]), "teams": n, "roster_positions": L["roster_positions"],
            "rec": sc.get("rec", 0), "pass_td": sc.get("pass_td", 4),
            "league_type": st.get("type", 0), "best_ball": st.get("best_ball", 0),
            "draft_month": time.gmtime((d.get("start_time") or 0) / 1000).tm_mon if d.get("start_time") else None,
            "draft_day": time.strftime("%m-%d", time.gmtime(d["start_time"] / 1000)) if d.get("start_time") else None,
            "rounds": (d.get("settings") or {}).get("rounds"),
            # one row per pick: player, roster (team number), keeper flag, years_exp at draft time
            "p": [p["player_id"] for p in picks],
            "r": [p.get("roster_id") or p.get("draft_slot") for p in picks],
            "k": [1 if p.get("is_keeper") else 0 for p in picks],
            "pos": [(p.get("metadata") or {}).get("position", "") for p in picks],
            "yrs": [(p.get("metadata") or {}).get("years_exp") for p in picks],
        }

    for s in SEASONS:
        Ls = accepted[s]
        rows = []
        with ThreadPoolExecutor(8) as ex:
            for d in ex.map(fetch_draft, Ls):
                if d:
                    rows.append(d)
        random.shuffle(rows)
        print(f"{minutes():5.1f}m season {s}: {len(rows)} snake drafts from {len(Ls)} leagues; calls {calls}", flush=True)
        players = season_players(s)
        with gzip.open(os.path.join(OUT, f"drafts-{s}.json.gz"), "wt") as f:
            json.dump(rows, f, separators=(",", ":"))
        with gzip.open(os.path.join(OUT, f"players-{s}.json.gz"), "wt") as f:
            json.dump(players, f, separators=(",", ":"))
        print(f"{minutes():5.1f}m season {s}: {len(players)} players written", flush=True)
    print("done; calls", calls)


if __name__ == "__main__":
    main()
