"""ESPN preseason season projections -> the replay's projection format {season: {sleeper_id: [std, rec, pass_td]}}.

  python research/benchmark/espn_to_replay.py ESPN_SEASON.csv SLEEPER_PLAYERS.json IDS.csv OUT.json

ESPN_SEASON.csv from fetch_espn.py; SLEEPER_PLAYERS.json = api.sleeper.app/v1/players/nfl (carries espn_id);
IDS.csv = DynastyProcess db_playerids.csv (espn_id <-> sleeper_id). Name + position is the last resort.
Seasons where ESPN no longer stores preseason totals for most players (2023, and 2026 which is rest-of-season) are skipped.
"""
import json, re, sys
import pandas as pd



def norm(n):
    return re.sub(r"[^a-z]", "", re.sub(r"\b(jr|sr|ii|iii|iv|v)\b\.?", "", str(n).lower()))


def id_map(pl, ids_path):
    m = {}
    ids = pd.read_csv(ids_path, dtype=str)
    for _, r in ids.dropna(subset=["espn_id", "sleeper_id"]).iterrows():
        m[r["espn_id"]] = r["sleeper_id"]
    for pid, p in pl.items():
        if p.get("espn_id"):
            m.setdefault(str(p["espn_id"]), pid)
    return m


def name_map(pl):
    out = {}
    for pid, p in pl.items():
        k = (norm(p.get("full_name") or f"{p.get('first_name','')}{p.get('last_name','')}"), p.get("position"))
        out.setdefault(k, []).append(pid)
    return {k: v[0] for k, v in out.items() if len(v) == 1}


def main():
    s = pd.read_csv(sys.argv[1], dtype={"espn_id": str})
    pl = json.load(open(sys.argv[2]))
    e2s = id_map(pl, sys.argv[3])
    nm = name_map(pl)
    out = {}
    for y, g in s.groupby("season"):
        g = g[g["season_proj"].fillna(0) > 0]
        if len(g) < 300 or y >= 2026:
            print("skip", y, len(g), file=sys.stderr)
            continue
        f = lambda r, k: float(r.get("s_" + k, 0) or 0) if pd.notna(r.get("s_" + k)) else 0.0
        d = {}
        for _, r in g.iterrows():
            sid = e2s.get(r["espn_id"]) or nm.get((norm(r["name"]), r["pos"]))
            if not sid:
                continue
            std = (0.04 * f(r, "pass_yd") + 4 * f(r, "pass_td") - 2 * f(r, "pass_int") + 0.1 * f(r, "rush_yd") + 6 * f(r, "rush_td")
                   + 0.1 * f(r, "rec_yd") + 6 * f(r, "rec_td") - 2 * f(r, "fum_lost"))
            games = 16 if y <= 2020 else 17
            k = 17 / games
            d[sid] = [round(std * k, 2), round(f(r, "rec") * k, 2), round(f(r, "pass_td") * k, 2)]
        out[str(y)] = d
        print(y, len(g), "mapped", len(d), file=sys.stderr)
    json.dump(out, open(sys.argv[4], "w"))


if __name__ == "__main__":
    main()
