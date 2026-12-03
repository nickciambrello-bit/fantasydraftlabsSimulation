"""Approach 1: replay real Sleeper drafts.

For each real league, one or two teams are handed to a bot that follows a
dossier; the other managers make their real picks (if the bot already took
their player, they take the best-ADP player left at the same position).
Every bot is compared with the plain-ADP bot in the same seat of the same
draft (a paired test), and with the real manager in that seat.

  python research/many-leagues/replay.py DATA_DIR OUT.json [--max-per-season N] [--own OWN.json]

--own adds our own projections (packages/projections/scripts/backtest_season.py writes the file).
"""
import json, math, random, sys
from collections import defaultdict
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from common import Bot, Context, load, positional_curve, season_score, slots_of, summarize

STRATS = [
    "adp",
    "market:vorp", "market:need", "market:vona", "market_age:vona", "market_prev:vona", "market_prev_age:vona",
    "blend_age:vona", "proj_age:vona", "proj:need",
    "oracle:need",
    "own:need", "ownblend25:need", "ownblend50:need", "ownblend75:need",
]
if __import__("os").environ.get("STRATS"):  # e.g. STRATS=adp,market:need,own:need
    STRATS = __import__("os").environ["STRATS"].split(",")
SEATS_PER_LEAGUE = 2
G = {}


def ctx_key(d):
    sf = "SUPER_FLEX" in d["roster_positions"] or d["roster_positions"].count("QB") > 1
    return (d["season"], d["rec"], d["pass_td"], sf)


def replay(d, ctx, slots, my_rid, bot):
    n = len(d["p"])
    teams = d["teams"]
    idx = ctx.idx
    gone, rosters = set(), defaultdict(list)
    for j in range(n):
        if d["k"][j] and d["p"][j] in idx:
            gone.add(idx[d["p"][j]])
            rosters[d["r"][j]].append(idx[d["p"][j]])
    nrounds = math.ceil(n / teams)
    mine_nos = [j + 1 for j in range(n) if d["r"][j] == my_rid and not d["k"][j]]
    for j in range(n):
        if d["k"][j]:
            continue
        rid = d["r"][j]
        pick_no, rnd = j + 1, j // teams + 1
        if rid == my_rid:
            nxt = [x for x in mine_nos if x > pick_no]
            c = bot.pick(rosters[rid], gone, pick_no, rnd, nrounds, nxt[0] if nxt else None)
        else:
            c = idx.get(d["p"][j])
            if c is None or c in gone:
                pos = d["pos"][j]
                c = None
                for i in bot.adp_rank:
                    if i not in gone and ctx.pos[i] == pos:
                        c = i
                        break
        if c is not None:
            gone.add(c)
            rosters[rid].append(c)
    return rosters


def work(args):
    li, d = args
    ctx = G["ctx"][ctx_key(d)]
    slots = slots_of(d["roster_positions"])
    if not ctx.values or d["teams"] * len(slots) > 200:
        return None
    idx = ctx.idx
    real = defaultdict(list)
    for j, pid in enumerate(d["p"]):
        if pid in idx:
            real[d["r"][j]].append(idx[pid])
    rids = sorted(set(d["r"]))
    if len(rids) != d["teams"]:
        return None
    real_scores = {r: season_score(ctx, real[r], slots) for r in rids}
    rng = random.Random(li)
    seats = rng.sample(rids, SEATS_PER_LEAGUE)
    out = []
    sd = G["sd"]
    for r in seats:
        rec = {"season": d["season"], "teams": d["teams"], "type": d.get("league_type", 0), "real": real_scores[r]}
        others = [real_scores[x] for x in rids if x != r]
        for s in STRATS:
            if s.startswith("market_prev") and np.all(np.isnan(ctx.prev_pg)):
                continue
            if s != "adp" and s.split(":")[0] not in ctx.values:
                continue
            bot = G["bots"].setdefault((ctx_key(d), s, d["teams"], tuple(slots)), Bot(ctx, s, slots, d["teams"], sd=sd))
            ro = replay(d, ctx, slots, r, bot)
            sc = season_score(ctx, ro[r], slots)
            rec[s] = sc
            rec[s + "#rank"] = sum(1 for o in others if o < sc) / len(others)
        rec["real#rank"] = sum(1 for o in others if o < real_scores[r]) / len(others)
        out.append(rec)
    return out


def scatter(drafts, ctxs):
    """How far real picks land from ADP (sd of pick - ADP rank), by ADP band, for the availability model."""
    res = defaultdict(list)
    for d in drafts:
        ctx = ctxs[ctx_key(d)]
        for j, pid in enumerate(d["p"]):
            i = ctx.idx.get(pid)
            if i is None or d["k"][j] or not ctx.has_adp[i]:
                continue
            res[min(int(ctx.adp[i] // 24), 8)].append(j + 1 - ctx.adp[i])
    return {b: (float(np.mean(v)), float(np.std(v)), len(v)) for b, v in sorted(res.items())}


def build_contexts(data_dir, seasons, own=None, attrs=None):
    """own: optional {season: {sleeper_id: [std, rec, pass_td]}} from packages/projections (our projections)."""
    raw = {s: load(data_dir, s) for s in seasons}
    own = own or {}
    attrs = attrs or {}
    ctxs = {}
    for s in seasons:
        drafts, players = raw[s]
        prev = raw.get(s - 1, (None, None))[1]
        # years_exp in the player feed is "as of crawl"; shift it to draft day using the drafted players' metadata.
        offs = []
        for d in drafts[:200]:
            for pid, y in zip(d["p"], d["yrs"]):
                if y is not None and pid in players and players[pid].get("yrs") is not None:
                    offs.append(int(y) - int(players[pid]["yrs"]))
        off = int(np.median(offs)) if offs else 0
        for key in sorted(set(ctx_key(d) for d in drafts)):
            ctxs[key] = Context(s, players, key[1], key[2], key[3], yrs_offset=off, prev=prev, own=own.get(str(s)), attrs=attrs.get(str(s)))
    # market curves: leave-one-season-out, per scoring
    for key, c in ctxs.items():
        others = [o for k2, o in ctxs.items() if k2[0] != key[0] and k2[1:] == key[1:]]
        if not others:
            others = [o for k2, o in ctxs.items() if k2[0] != key[0]]
        c.set_market(positional_curve(others) if others else positional_curve([c]))
    return raw, ctxs


def main():
    data_dir, out_path = sys.argv[1], sys.argv[2]
    maxn = int(sys.argv[sys.argv.index("--max-per-season") + 1]) if "--max-per-season" in sys.argv else 10**9
    seasons = [int(x) for x in (sys.argv[sys.argv.index("--seasons") + 1].split(",") if "--seasons" in sys.argv else range(2019, 2026))]
    own = json.load(open(sys.argv[sys.argv.index("--own") + 1])) if "--own" in sys.argv else None
    attrs = json.load(open(sys.argv[sys.argv.index("--attrs") + 1])) if "--attrs" in sys.argv else None
    raw, ctxs = build_contexts(data_dir, seasons, own, attrs)
    alld = [d for s in seasons for d in raw[s][0][:maxn]]
    sc = scatter(alld, ctxs)
    # sd = a + b*adp fitted on the band sds
    bands = [b for b in sc if b < 8]  # past ADP ~190 the "scatter" is mostly undrafted fliers
    xs = np.array([b * 24 + 12 for b in bands]); ys = np.array([sc[b][1] for b in bands])
    b, a = np.polyfit(xs, ys, 1)
    G["sd"] = (max(1.0, float(a)), max(0.0, float(b)))
    G["ctx"], G["bots"] = ctxs, {}
    print("scatter by ADP band (mean, sd, n):", sc, "fit sd = %.1f + %.3f*ADP" % G["sd"], file=sys.stderr)
    jobs = list(enumerate(alld))
    rows = []
    with Pool(int(__import__("os").environ.get("PROCS", "4"))) as pool:
        for k, r in enumerate(pool.imap_unordered(work, jobs, chunksize=8)):
            if r:
                rows.extend(r)
            if k % 500 == 0:
                print(k, "/", len(jobs), file=sys.stderr, flush=True)
    json.dump({"rows": rows, "scatter": sc, "sd_fit": G["sd"]}, open(out_path, "w"))
    report(rows)


def report(rows):
    print(f"{len(rows)} team-seasons from real drafts")
    for s in STRATS + ["real"]:
        by = defaultdict(list)
        for r in rows:
            if s in r:
                by[r["season"]].append(r[s] - r["adp"])
        if not by:
            continue
        x = summarize(by)
        rk = np.mean([r[s + "#rank"] for r in rows if s + "#rank" in r])
        print(f"{s:24s} vs ADP {x['mean']:+6.1f}  CI naive [{x['ci_naive'][0]:+.1f},{x['ci_naive'][1]:+.1f}]  CI season [{x['ci_season'][0]:+.1f},{x['ci_season'][1]:+.1f}]  beats ADP {x['win_rate']:.2f}  rank% {rk:.2f}  {x['by_season']}")


if __name__ == "__main__":
    main()
