"""Pre-draft dossier backtest on JandO's real drafts.

For every season and every draft slot, a bot replaces that team's real
(non-keeper) picks. Opponents make their real picks; if the bot already took
that player, they take the best-ADP player left at the same position. The bot
sees a different "dossier" (information set) per strategy. Each resulting
team is scored on what its players actually scored: best weekly lineup,
weeks 1-14 (regular season, no waivers), compared with the real manager's
team built from the same draft.
"""
import json, math, sys, random, statistics as st
from collections import defaultdict

DATA = json.load(open(sys.argv[1]))
WEEKS = range(0, 13) if "--2026" in sys.argv else range(0, 14)
FLEX = {"FLEX": {"RB", "WR", "TE"}, "SUPER_FLEX": {"QB", "RB", "WR", "TE"}, "REC_FLEX": {"WR", "TE"}, "WRRB_FLEX": {"WR", "RB"}}


def slots_of(s):
    return [x for x in s["roster_positions"] if x not in ("BN", "IR", "TAXI")]


def lineup_pts(players, slots, pts):
    """Greedy best lineup for one week. players: list of (pos, pts)."""
    pool = sorted(((pts[i], pos) for i, pos in players), reverse=True)
    used = [False] * len(pool)
    total = 0.0
    order = [s for s in slots if s not in FLEX] + [s for s in slots if s in FLEX]
    for slot in order:
        ok = FLEX.get(slot, {slot})
        for k, (v, pos) in enumerate(pool):
            if not used[k] and pos in ok:
                used[k] = True
                total += v
                break
    return total


def season_score(roster, P, slots):
    tot = 0.0
    for w in WEEKS:
        ps = [(P[pid]["wk"][w], P[pid]["pos"]) for pid in roster if pid in P]
        tot += lineup_pts([(i, pos) for i, (_, pos) in enumerate(ps)], slots, [v for v, _ in ps])
    return tot


def adp_key(s):
    rec = s["scoring_settings"].get("rec", 0)
    sf = "SUPER_FLEX" in s["roster_positions"]
    if sf:
        return "adp_2qb"
    return "adp_ppr" if rec >= 1 else "adp_half_ppr" if rec >= 0.5 else "adp_std"


def prep(s):
    P = s["players"]
    k = adp_key(s)
    for pid, p in P.items():
        p.setdefault("market", 0.0)
        a = p["adp"].get(k) or p["adp"].get("adp_ppr") or p["adp"].get("adp_half_ppr")
        p["ADPraw"] = a if a and a < 999 else 999
    order = sorted(P, key=lambda i: P[i]["ADPraw"])
    for r, pid in enumerate(order):
        P[pid]["ADP"] = r + 1 if P[pid]["ADPraw"] < 999 else 400
    # Market-implied points: the k-th player at a position by ADP gets the k-th best projection at that position.
    for pos in ("QB", "RB", "WR", "TE", "K", "DEF"):
        ids = [i for i in order if P[i]["pos"] == pos]
        projs = sorted((P[i]["projW13"] * 17 for i in ids), reverse=True)
        for k, i in enumerate(ids):
            P[i]["market"] = projs[k] if P[i]["ADPraw"] < 999 and k < len(projs) else 0.0
    for pid, p in P.items():
        prev = p.get("prevWk") or []
        g = [x for x in prev[:17] if x]
        p["prevPG"] = sum(g) / len(g) if len(g) >= 4 else None
        p["prevG"] = len(g)
        # projection sources
        # Sleeper's season projections were revised after the fact (injured players show 0), so they are not used.
        # Week 1-3 projections, with players ruled out by then given their market-implied points instead.
        w13 = p["projW13"] * 17
        p["projS"] = w13 if (w13 > 0 and w13 >= 0.5 * p["market"]) or p["ADP"] >= 250 else p["market"]
        p["consensus"] = 0.5 * p["projS"] + 0.5 * p["market"] if p["market"] else p["projS"]
        p["actual"] = sum(p["wk"][w] for w in WEEKS)
    return P


def replacement(P, slots, teams, key):
    """Points of the first player left at each position once every team's starting lineup is filled by `key`."""
    pool = sorted((pid for pid in P if P[pid]["pos"] in ("QB", "RB", "WR", "TE", "K", "DEF")), key=lambda i: -P[i][key])
    need = defaultdict(int)
    for sl in slots:
        need[sl] += teams
    taken = set()
    for sl in [s for s in need if s not in FLEX] + [s for s in need if s in FLEX]:
        ok = FLEX.get(sl, {sl})
        n = need[sl]
        for pid in pool:
            if n == 0:
                break
            if pid not in taken and P[pid]["pos"] in ok:
                taken.add(pid)
                n -= 1
    repl = {}
    for pos in ("QB", "RB", "WR", "TE", "K", "DEF"):
        left = [P[i][key] for i in pool if i not in taken and P[i]["pos"] == pos]
        repl[pos] = left[0] if left else 0
    return repl


def p_avail(adp, cur, nxt, public=False):
    """P(still there at pick nxt | there at pick cur), draft spot ~ Normal(adp, sd)."""
    sd = (0.5 + 0.1 * adp) if public else SD_BASE + SD_SLOPE * adp  # JandO's real picks strayed from Sleeper ADP by ~17-25 picks (sd)
    cdf = lambda x: 0.5 * (1 + math.erf((x - adp) / (sd * math.sqrt(2))))
    there_now = 1 - cdf(cur)
    if there_now <= 1e-6:
        return 0.0
    return max(0.0, min(1.0, (1 - cdf(nxt)) / there_now))


def value_key(strategy):
    if ":" in strategy:
        return strategy.split(":")[0] + "".join("_" + x for x in strategy.split(":")[2:] if x in ("prev", "age"))
    return _old_value_key(strategy)


def _old_value_key(strategy):
    return {"adp": None, "proj_raw": "projS", "vorp": "projS", "vorp_need": "projS", "vona": "projS",
            "market_vona": "market", "consensus_vona": "consensus", "consensus_prev": "blend", "consensus_prev_age": "blend_age",
            "oracle": "actual"}[strategy]


AGE_ADJ = {"RB": [(0, 26, 1.0), (27, 27, 0.95), (28, 99, 0.88)], "WR": [(0, 29, 1.0), (30, 31, 0.95), (32, 99, 0.88)],
           "TE": [(0, 30, 1.0), (31, 99, 0.93)], "QB": [(0, 34, 1.0), (35, 99, 0.93)]}


def add_blends(P):
    for p in P.values():
        for base in ("market", "projS", "consensus"):
            b = p[base]
            if p["prevPG"] is not None and b > 0:
                b = 0.75 * b + 0.25 * p["prevPG"] * 17
            p[base + "_prev"] = b
            y = int(p.get("yrs") or 0)
            m = {"RB": 0.9 if y >= 6 else 1.0, "WR": 0.92 if y >= 9 else 1.0, "TE": 0.93 if y >= 10 else 1.0, "QB": 0.93 if y >= 14 else 1.0}.get(p["pos"], 1.0)
            p[base + "_age"] = p[base] * m
            p[base + "_prev_age"] = b * m
        b = p["consensus"]
        if p["prevPG"] is not None:
            b = 0.75 * b + 0.25 * p["prevPG"] * 17
        p["blend"] = b
        mult = 1.0
        y = int(p.get("yrs") or 0)  # Sleeper has no age for past seasons; years in the league stands in.
        mult = {"RB": 0.9 if y >= 6 else 1.0, "WR": 0.92 if y >= 9 else 1.0, "TE": 0.93 if y >= 10 else 1.0, "QB": 0.93 if y >= 14 else 1.0}.get(p["pos"], 1.0)
        p["blend_age"] = b * mult


def run_draft(s, P, my_rid, strategy, repl_cache):
    teams = s["total_rosters"]
    slots = slots_of(s)
    picks = sorted(s["picks"], key=lambda x: x["pick_no"])
    nrounds = max(p["round"] for p in picks)
    gone = set(p["player_id"] for p in picks if p["is_keeper"])
    rosters = defaultdict(list)
    for p in picks:
        if p["is_keeper"]:
            rosters[p["roster_id"]].append(p["player_id"])
    my_pick_nos = [p["pick_no"] for p in picks if p["roster_id"] == my_rid and not p["is_keeper"]]
    key = value_key(strategy)
    repl = repl_cache.setdefault(key, replacement(P, slots, teams, key)) if key else None
    avail_ids = [pid for pid in P if P[pid]["pos"] in ("QB", "RB", "WR", "TE", "K", "DEF")]
    for p in picks:
        if p["is_keeper"]:
            continue
        rid = p["roster_id"]
        if rid == my_rid:
            choice = bot_pick(s, P, rosters[my_rid], gone, avail_ids, p, my_pick_nos, strategy, key, repl, slots, nrounds)
        else:
            choice = p["player_id"]
            if choice in gone or choice not in P:
                pos = p["pos"]
                cands = [i for i in avail_ids if i not in gone and P[i]["pos"] == pos]
                if choice in P and choice not in gone:
                    pass
                elif cands:
                    choice = min(cands, key=lambda i: P[i]["ADP"])
                elif choice in gone:
                    choice = min((i for i in avail_ids if i not in gone), key=lambda i: P[i]["ADP"])
        gone.add(choice)
        rosters[rid].append(choice)
    return rosters


def starters_value(roster, P, key, slots, repl):
    vals = [(max(0.0, P[i][key] - repl[P[i]["pos"]]), P[i]["pos"]) for i in roster if i in P]
    return lineup_pts([(k, pos) for k, (_, pos) in enumerate(vals)], slots, [v for v, _ in vals])


def bot_pick(s, P, mine, gone, avail_ids, pick, my_pick_nos, strategy, key, repl, slots, nrounds):
    avail = [i for i in avail_ids if i not in gone]
    rnd = pick["round"]
    left_rounds = nrounds - rnd
    have = defaultdict(int)
    for i in mine:
        if i in P:
            have[P[i]["pos"]] += 1
    need_kd = [x for x in ("K", "DEF") if have[x] == 0 and x in slots]
    # Everyone: K and DEF only in the last rounds, one each.
    if left_rounds < len(need_kd):
        pos = need_kd[0]
        c = [i for i in avail if P[i]["pos"] == pos]
        return max(c, key=lambda i: P[i]["projS"]) if c else min(avail, key=lambda i: P[i]["ADP"])
    avail = [i for i in avail if P[i]["pos"] not in ("K", "DEF")]
    caps = {"QB": 3 if "SUPER_FLEX" in slots else 2, "TE": 2}
    avail = [i for i in avail if have[P[i]["pos"]] < caps.get(P[i]["pos"], 99)]
    if strategy == "adp":
        return min(avail, key=lambda i: P[i]["ADP"])
    if strategy in ("proj_raw", "proj_w13", "oracle_raw"):
        return max(avail, key=lambda i: P[i][key])
    top = sorted(avail, key=lambda i: -(P[i][key] - repl[P[i]["pos"]]))[:40]
    if strategy == "vorp":
        return top[0]
    base = starters_value(mine, P, key, slots, repl)
    def marginal(i):
        v = max(0.0, P[i][key] - repl[P[i]["pos"]])
        gain = starters_value(mine + [i], P, key, slots, repl) - base
        return gain + 0.3 * (v - gain)  # bench/insurance value at 30%
    method = strategy.split(":")[1] if ":" in strategy else None
    if method == "vorp":
        return top[0]
    if strategy in ("vorp_need", "oracle") or method == "need":
        return max(top, key=marginal)
    # VONA: value now minus what the same position should still offer at my next pick.
    nxt = [n for n in my_pick_nos if n > pick["pick_no"]]
    if not nxt:
        return max(top, key=marginal)
    nn = nxt[0]
    by_pos = defaultdict(list)
    for i in top:
        by_pos[P[i]["pos"]].append(i)
    def expected_next(i):
        e, none_left = 0.0, 1.0
        for j in by_pos[P[i]["pos"]]:
            if j == i:
                continue
            pa = p_avail(P[j]["ADP"], pick["pick_no"], nn, "sdpub" in strategy)
            e += none_left * pa * marginal(j)
            none_left *= 1 - pa
        return e
    return max(top, key=lambda i: marginal(i) + 0.5 * (marginal(i) - expected_next(i)))


SD_BASE, SD_SLOPE = 12.0, 0.07
STRATS = ["adp",
  "market:vorp", "market:need", "market:vona", "market:vona:sdpub", "market:vona:prev", "market:vona:age", "market:vona:prev:age",
  "proj_raw", "projS:vorp", "projS:need", "projS:vona", "projS:vona:age",
  "consensus:need", "consensus:vona", "consensus:vona:age", "consensus:vona:prev:age",
  "oracle"]


def main():
    results = defaultdict(list)  # strategy -> list of (season, rid, pts, pct_rank)
    real = []
    for s in DATA:
        if not s["picks"] or (s["season"] >= 2026) != ("--2026" in sys.argv):
            continue
        P = prep(s)
        add_blends(P)
        slots = slots_of(s)
        rids = sorted(set(p["roster_id"] for p in s["picks"]))
        # real teams from the draft
        rr = defaultdict(list)
        for p in s["picks"]:
            rr[p["roster_id"]].append(p["player_id"])
        real_scores = {r: season_score(rr[r], P, slots) for r in rids}
        for r in rids:
            real.append((s["season"], r, real_scores[r]))
        repl_cache = {}
        for strat in STRATS:
            for r in rids:
                ro = run_draft(s, P, r, strat, repl_cache)
                sc = {x: season_score(ro[x], P, slots) for x in rids}
                mine = sc[r]
                rank = sum(1 for x in rids if x != r and sc[x] < mine) / (len(rids) - 1)
                results[strat].append((s["season"], r, mine, rank, mine - real_scores[r]))
        print("done", s["season"], file=sys.stderr)
    out = {"strategies": {}, "seasons": sorted(set(x[0] for x in real))}
    for strat, rows in results.items():
        out["strategies"][strat] = {
            "mean_pts": st.mean(x[2] for x in rows),
            "mean_pct_rank": st.mean(x[3] for x in rows),
            "top3_rate": st.mean(1 if x[3] >= 9 / 11 else 0 for x in rows),
            "mean_vs_real_manager": st.mean(x[4] for x in rows),
            "beat_real_manager_rate": st.mean(1 if x[4] > 0 else 0 for x in rows),
            "by_season": {str(se): st.mean(x[2] for x in rows if x[0] == se) for se in out["seasons"]},
            "n": len(rows),
        }
    out["real_mean_pts"] = st.mean(x[2] for x in real)
    base = {(x[0], x[1]): x[2] for x in results["adp"]}
    for strat, rows in results.items():
        diffs = [x[2] - base[(x[0], x[1])] for x in rows]
        out["strategies"][strat]["vs_adp"] = st.mean(diffs)
        out["strategies"][strat]["vs_adp_se"] = st.pstdev(diffs) / math.sqrt(len(diffs))
        seas = sorted(set(x[0] for x in rows))
        out["strategies"][strat]["vs_adp_by_season"] = {str(se): st.mean(x[2] - base[(x[0], x[1])] for x in rows if x[0] == se) for se in seas}
    json.dump(out, open(sys.argv[2], "w"), indent=1)
    out_s = out
    for k, v in out["strategies"].items():
        print(f"{k:24s} vsADP {v.get('vs_adp',0):+5.0f}±{v.get('vs_adp_se',0):3.0f} {' '.join(f'{z:+4.0f}' for z in v.get('vs_adp_by_season',{}).values())} pts {v['mean_pts']:.0f}  rank% {v['mean_pct_rank']:.2f}  top3 {v['top3_rate']:.2f}  vsReal {v['mean_vs_real_manager']:+.0f}  beat {v['beat_real_manager_rate']:.2f}")
    print("real managers mean", round(out["real_mean_pts"]))


if __name__ == "__main__":
    main()
