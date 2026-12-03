"""Approach 2: simulated leagues.

Bots draft like real Sleeper managers: each has his own board = ADP plus
personal noise (sized to how far real picks stray from ADP, by ADP range)
plus each position's real lean (e.g. RBs taken early), with sensible roster
caps and K/DEF in the last rounds. Seasons are scored with what players really
scored. Our team follows a dossier; every strategy faces the exact same
opponents and draft slot (common random numbers), so differences are paired.

  python research/many-leagues/sim.py DATA_DIR OUT.json [--sims N] [--style public|jando]
"""
import json, math, random, sys
from collections import defaultdict
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from common import Bot, season_score, slots_of, summarize
from replay import build_contexts, ctx_key

ROSTER = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "K", "DEF"] + ["BN"] * 6
DOSSIERS = ["adp", "market:vorp", "market:need", "market:vona", "market_age:vona", "market_prev_age:vona", "blend_age:vona", "proj_age:vona"]
RULES = [None, "zero_rb", "robust_rb", "hero_rb", "early_qb", "late_qb", "early_te"]
G = {}


def calibrate(drafts, ctxs):
    """Real managers: mean lean by position and spread by ADP range (non-keeper picks)."""
    lean, spread = defaultdict(list), defaultdict(list)
    for d in drafts:
        c = ctxs[ctx_key(d)]
        for j, pid in enumerate(d["p"]):
            i = c.idx.get(pid)
            if i is None or d["k"][j] or not c.has_adp[i] or c.adp[i] >= 192:
                continue
            res = j + 1 - c.adp[i]
            lean[c.pos[i]].append(res)
            spread[int(c.adp[i] // 24)].append(res)
    lean = {p: float(np.median(v)) for p, v in lean.items()}
    xs = np.array([b * 24 + 12 for b in sorted(spread)])
    ys = np.array([np.std(spread[b]) for b in sorted(spread)])
    b, a = np.polyfit(xs, ys, 1)
    return {"lean": lean, "sd": (max(2.0, float(a)), max(0.0, float(b)))}


def opp_pick(c, board, mine, gone, rnd, nrounds, slots):
    have = defaultdict(int)
    for i in mine:
        have[c.pos[i]] += 1
    need_kd = [x for x in ("K", "DEF") if have[x] == 0 and x in slots]
    late = nrounds - rnd < len(need_kd)
    for i in board:
        if i in gone:
            continue
        p = c.pos[i]
        if late:
            if p == need_kd[0]:
                return i
            continue
        if p in ("K", "DEF") and (have[p] or nrounds - rnd > 2):
            continue
        if have[p] >= {"QB": 2, "TE": 2}.get(p, 8):
            continue
        return i
    return None


def one_sim(args):
    key, sim_id, teams, style = args
    c = G["ctx"][key]
    slots = slots_of(ROSTER)
    cal = G["cal"][style]
    rng = np.random.default_rng(sim_id * 7919 + key[0])
    cand = [i for i in np.argsort(c.adp) if c.has_adp[i]][:320]
    a, b = cal["sd"]
    boards = []
    for t in range(teams):
        noise = np.array([c.adp[i] + cal["lean"].get(c.pos[i], 0) + rng.normal(0, a + b * c.adp[i]) for i in cand])
        boards.append([cand[k] for k in np.argsort(noise)])
    me = int(rng.integers(teams))
    nrounds = len(ROSTER)
    order = []
    for r in range(nrounds):
        seq = list(range(teams)) if r % 2 == 0 else list(range(teams))[::-1]
        order += [(r + 1, t) for t in seq]
    my_nos = [k + 1 for k, (_, t) in enumerate(order) if t == me]
    out = {"season": key[0], "slot": me + 1}
    for dossier in DOSSIERS:
        for rule in RULES:
            if rule and dossier not in G["rule_bases"]:
                continue
            bk = (key, dossier, rule, style)
            bot = G["bots"].get(bk)
            if bot is None:
                bot = G["bots"][bk] = Bot(c, dossier, slots, teams, sd=cal["sd"], rule=rule)
            gone, ro = set(), defaultdict(list)
            for k, (rnd, t) in enumerate(order):
                if t == me:
                    nxt = [x for x in my_nos if x > k + 1]
                    i = bot.pick(ro[t], gone, k + 1, rnd, nrounds, nxt[0] if nxt else None)
                else:
                    i = opp_pick(c, boards[t], ro[t], gone, rnd, nrounds, slots)
                if i is not None:
                    gone.add(i)
                    ro[t].append(i)
            mine = season_score(c, ro[me], slots)
            others = [season_score(c, ro[t], slots) for t in range(teams) if t != me] if dossier == "adp" and rule is None else None
            if others is not None:
                out["field"] = others
            out[f"{dossier}|{rule or '-'}"] = mine
    srt = sorted(out["field"])
    for k in list(out):
        if "|" in k:
            out[k + "#rank"] = sum(1 for o in srt if o < out[k]) / len(srt)
    del out["field"]
    return out


def main():
    data_dir, out_path = sys.argv[1], sys.argv[2]
    sims = int(sys.argv[sys.argv.index("--sims") + 1]) if "--sims" in sys.argv else 200
    seasons = [int(x) for x in (sys.argv[sys.argv.index("--seasons") + 1].split(",") if "--seasons" in sys.argv else range(2019, 2026))]
    rec = float(sys.argv[sys.argv.index("--rec") + 1]) if "--rec" in sys.argv else 0.5
    raw, ctxs = build_contexts(data_dir, seasons)
    alld = [d for s in seasons for d in raw[s][0]]
    pub = calibrate([d for d in alld if d["teams"] == 12], ctxs)
    jando = {"lean": {"QB": 5, "RB": -18, "WR": -9, "TE": -5, "K": 25, "DEF": -6}, "sd": (max(pub["sd"][0], 17.0), max(pub["sd"][1], 0.1))}
    G["cal"] = {"public": pub, "jando": jando}
    print("calibration", G["cal"], file=sys.stderr)
    # same scoring context for every season: 12 teams, 1QB, chosen reception scoring, 4pt pass TD
    from common import Context, load, positional_curve
    G["ctx"] = {}
    for s in seasons:
        prev = raw.get(s - 1, (None, None))[1]
        off = next((cc.yrs_off for k, cc in ctxs.items() if k[0] == s), s - 2026)  # player feed is "as of" the 2026 crawl
        G["ctx"][(s, rec, 4, False)] = Context(s, raw[s][1], rec, 4, False, yrs_offset=off, prev=prev)
    for k, c in G["ctx"].items():
        c.set_market(positional_curve([o for k2, o in G["ctx"].items() if k2[0] != k[0]]))
    G["bots"], G["rule_bases"] = {}, {"market_age:vona", "adp"}
    rows = {}
    for style in ("public", "jando"):
        jobs = [(k, n, 12, style) for k in G["ctx"] for n in range(sims)]
        with Pool(int(__import__("os").environ.get("PROCS", "4"))) as pool:
            rows[style] = list(pool.imap_unordered(one_sim, jobs, chunksize=4))
        print(style, "done", len(rows[style]), file=sys.stderr)
    json.dump({"rows": rows, "calibration": G["cal"]}, open(out_path, "w"))
    report(rows)


def report(rows):
    for style, rs in rows.items():
        print(f"\n== opponents draft like {style} Sleeper managers: {len(rs)} simulated drafts ==")
        keys = [k for k in rs[0] if "|" in k and not k.endswith("#rank")]
        for base_k in ("adp|-", "market_age:vona|-"):
            print(f"-- vs {base_k}")
            for k in keys:
                by = defaultdict(list)
                for r in rs:
                    by[r["season"]].append(r[k] - r[base_k])
                x = summarize(by)
                rk = np.mean([r[k + "#rank"] for r in rs])
                top3 = np.mean([r[k + "#rank"] >= 9 / 11 for r in rs])
                print(f"{k:28s} {x['mean']:+6.1f}  CI season [{x['ci_season'][0]:+.1f},{x['ci_season'][1]:+.1f}]  naive [{x['ci_naive'][0]:+.1f},{x['ci_naive'][1]:+.1f}]  better {x['win_rate']:.2f}  pts-rank {rk:.2f} top3 {top3:.2f} {x['by_season']}")


if __name__ == "__main__":
    main()
