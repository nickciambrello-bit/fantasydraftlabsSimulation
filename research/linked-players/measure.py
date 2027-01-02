"""Measures how fantasy scores move together: teammates (QB with his WR/TE, ...) and opponents
in the same game. Research only; results in docs/backtests/linked-players.md.

  python3 research/linked-players/measure.py GAMES.csv [--exclude SEASON] [--json OUT.json]

Each game is turned into a "how good was this week for him" score: where actual / projection falls
among all games at his position and projection size (a percentile), mapped to a normal score.
Then, for every pair of fantasy-relevant players in the same NFL game, the correlation of those
scores, by pair type. --exclude leaves a season out (so a backtest season never sees its own games).
"""
import argparse, json, sys
from collections import defaultdict
import numpy as np
import pandas as pd
from scipy.stats import norm, rankdata

ap = argparse.ArgumentParser()
ap.add_argument("games")
ap.add_argument("--exclude", type=int, action="append", default=[])
ap.add_argument("--json")
ap.add_argument("--by-season", action="store_true")
ap.add_argument("--links", help="write the link table the engine reads (data/player-links.json format)")
a = ap.parse_args()

d = pd.read_csv(a.games)
d = d[~d.season.isin(a.exclude)].copy()
# Fantasy-relevant: the players people actually start.
MIN = {"QB": 10, "RB": 6, "WR": 6, "TE": 5, "K": 5, "DEF": 4}
d = d[d.proj >= d.pos.map(MIN)].copy()
d["band"] = pd.qcut(d.groupby("pos").proj.rank(pct=True), 4, labels=False)
d["ratio"] = d.actual / d.proj
d["u"] = d.groupby(["pos", "band"]).ratio.transform(lambda s: (rankdata(s) - 0.5) / len(s))
d["z"] = norm.ppf(d.u)

ORDER = ["QB", "RB", "WR", "TE", "K", "DEF"]
pairs = defaultdict(list)
for (season, week), g in d.groupby(["season", "week"]):
    rows = g[["pos", "team", "opp", "z"]].values
    for i in range(len(rows)):
        for j in range(i + 1, len(rows)):
            pi, ti, oi, zi = rows[i]
            pj, tj, oj, zj = rows[j]
            if ti == tj:
                rel = "same"
            elif ti == oj:
                rel = "opp"
            else:
                continue
            if ORDER.index(pi) > ORDER.index(pj):
                pi, pj, zi, zj = pj, pi, zj, zi
            pairs[(rel, pi, pj, season if a.by_season else 0)].append((zi, zj))

out = []
for (rel, pi, pj, s), v in sorted(pairs.items()):
    x = np.array(v)
    if len(x) < 100:
        continue
    r = float(np.corrcoef(x[:, 0], x[:, 1])[0, 1])
    se = (1 - r * r) / np.sqrt(len(x))
    out.append({"rel": rel, "a": pi, "b": pj, "season": s, "n": len(x), "r": round(r, 3), "se": round(float(se), 3)})
res = pd.DataFrame(out)
if a.by_season:
    print(res.pivot_table(index=["rel", "a", "b"], columns="season", values="r").round(2).to_string())
else:
    print(res.to_string(index=False))
if a.json:
    json.dump(out, open(a.json, "w"), indent=1)
if a.links:
    table = {"same": {}, "opp": {}}
    for o in out:
        table[o["rel"]][f'{o["a"]}-{o["b"]}'] = o["r"]
    doc = {
        "version": 1,
        "description": "Correlation of players' weekly 'how good a week' scores (normal scores of actual / Sleeper projection, by position and projection size) for pairs in the same NFL game: same = teammates, opp = opposing teams. Sleeper projections + half-PPR results, fantasy-relevant players only. See docs/backtests/linked-players.md.",
        "seasons": sorted(set(int(s) for s in d.season.unique())),
        "pairs": sum(o["n"] for o in out),
        "same": table["same"],
        "opp": table["opp"],
    }
    json.dump(doc, open(a.links, "w"), indent=1)
