"""Draft-day flags for the players in the engine's historical ADP lists (2018-2025):
missed = veteran who played under 10 games the season before; rookie. Matched by name + position.

  python research/draft-plan/make_flags.py OUT.json   (needs packages/projections; downloads nflverse data)
"""
import json, os, re, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../../packages/projections"))
from fdl_proj.dataset import build_table

norm = lambda n: re.sub(r"\b(jr|sr|ii|iii|iv|v)\b", "", re.sub(r"[^a-z ]", "", n.lower())).replace("  ", " ").strip()
rows, _, _, _ = build_table(2018, 2025, 2015)
adp = json.load(open(os.path.join(os.path.dirname(__file__), "../../packages/engine/data/historical-adp.json")))["seasons"]
out, miss = {}, 0
for s, lst in adp.items():
    r = rows[rows.season == int(s)]
    look = {(norm(n), p): (g1, rk) for n, p, g1, rk in zip(r.full_name, r.position, r.g1, r.rookie)}
    d = {}
    for name, pos, _ in lst:
        v = look.get((norm(name), pos))
        if v is None:
            miss += 1
            continue
        d[f"{name}|{pos}"] = {"missed": int(v[1] == 0 and v[0] < 10), "rookie": int(v[1] == 1)}
    out[s] = d
json.dump(out, open(sys.argv[1], "w"), indent=0)
print("unmatched", miss, {s: sum(x["missed"] for x in d.values()) for s, d in out.items()})
