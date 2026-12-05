"""Preseason rankings head-to-head: Sleeper's ADP vs ESPN's preseason projections vs ours, graded on real seasons.

  python research/benchmark/draft_accuracy.py PLAYERS_DIR ESPN_REPLAY.json OURS.json OUT.md

PLAYERS_DIR  research/many-leagues/data (players-{season}.json.gz: Sleeper ADP + weekly half-PPR parts)
ESPN_REPLAY  espn_to_replay.py output; OURS = backtest_season.py own-projections.json (both {season: {sleeper_id: [std, rec, ptd]}})

Graded on players Sleeper drafters took in the top 200 (half-PPR ADP) that every source ranked. Points = weeks 1-14
half-PPR (the fantasy regular season; same as the draft replay). Two questions a drafter actually faces:
  1. Within a position, does the order match how the season went? (rank correlation)
  2. Two players at the same position going within 12 picks of each other: how often did the ranking prefer the one
     who scored more? (the "who do I take here" call)
"""
import gzip, json, sys
from collections import defaultdict

import numpy as np

WEEKS, REC = 14, 0.5
POS = ("QB", "RB", "WR", "TE")


def spearman(a, b):
    ra, rb = np.argsort(np.argsort(a)), np.argsort(np.argsort(b))
    return float(np.corrcoef(ra, rb)[0, 1])


def main():
    pdir, espn_p, ours_p, out = sys.argv[1:5]
    espn, ours = json.load(open(espn_p)), json.load(open(ours_p))
    rows = []
    for s in range(2019, 2026):
        if str(s) not in espn or str(s) not in ours:
            continue
        pl = json.load(gzip.open(f"{pdir}/players-{s}.json.gz", "rt"))
        e, o = espn[str(s)], ours[str(s)]
        for pid, p in pl.items():
            a = (p.get("adp") or {}).get("adp_half_ppr", 999)
            if p["pos"] not in POS or a > 200 or pid not in e or pid not in o:
                continue
            act = sum(w[0] + REC * w[1] for w in p["wk"][:WEEKS])
            half = lambda t: t[0] + REC * t[1]
            rows.append({"season": s, "pos": p["pos"], "adp": a, "espn": half(e[pid]), "ours": half(o[pid]), "actual": act})
    if not rows:
        sys.exit("no seasons with all sources")
    seasons = sorted({r["season"] for r in rows})
    src = {"adp": "Sleeper ADP (the market)", "espn": "ESPN preseason projections", "ours": "Our projections (model only)"}
    score = lambda r, k: -r["adp"] if k == "adp" else r[k]
    res = defaultdict(lambda: defaultdict(dict))
    for s in seasons:
        for k in src:
            cors, n_all, right, pairs = [], 0, 0, 0
            for pos in POS:
                x = [r for r in rows if r["season"] == s and r["pos"] == pos]
                if len(x) < 8:
                    continue
                cors.append((spearman([score(r, k) for r in x], [r["actual"] for r in x]), len(x)))
                for i in range(len(x)):
                    for j in range(i + 1, len(x)):
                        if abs(x[i]["adp"] - x[j]["adp"]) > 12 or x[i]["actual"] == x[j]["actual"]:
                            continue
                        pairs += 1
                        right += (score(x[i], k) - score(x[j], k)) * (x[i]["actual"] - x[j]["actual"]) > 0
            res[s][k] = {"rho": sum(c * n for c, n in cors) / sum(n for _, n in cors), "pairs": right / pairs, "npairs": pairs,
                         "n": sum(n for _, n in cors)}
    L = ["# Preseason rankings: Sleeper ADP vs ESPN projections vs ours", "",
         f"Seasons {', '.join(map(str, seasons))} (ESPN no longer stores 2023 preseason numbers). Players drafted in Sleeper's top 200 "
         "that every source ranked; points = weeks 1-14 half-PPR.", "",
         "## Within-position order (rank correlation with the real season, higher is better)", "",
         "| Season | Players | " + " | ".join(src.values()) + " |", "|---|---|" + "---|" * len(src)]
    for s in seasons:
        L.append(f"| {s} | {res[s]['adp']['n']} | " + " | ".join(f"{res[s][k]['rho']:.3f}" for k in src) + " |")
    L.append("| **All** | | " + " | ".join(f"**{np.mean([res[s][k]['rho'] for s in seasons]):.3f}**" for k in src) + " |")
    L += ["", "## Same position, going within 12 picks: preferred the player who scored more", "",
          "| Season | Pairs | " + " | ".join(src.values()) + " |", "|---|---|" + "---|" * len(src)]
    for s in seasons:
        L.append(f"| {s} | {res[s]['adp']['npairs']:,} | " + " | ".join(f"{res[s][k]['pairs'] * 100:.1f}%" for k in src) + " |")
    L.append("| **All** | | " + " | ".join(f"**{np.mean([res[s][k]['pairs'] for s in seasons]) * 100:.1f}%**" for k in src) + " |")
    wins = {k: sum(res[s][k]["rho"] > res[s]["espn"]["rho"] for s in seasons) for k in ("adp", "ours")}
    L += ["", f"Seasons beating ESPN on rank correlation: Sleeper ADP {wins['adp']}/{len(seasons)}, ours {wins['ours']}/{len(seasons)}."]
    open(out, "w").write("\n".join(L) + "\n")
    print("\n".join(L))


if __name__ == "__main__":
    main()
