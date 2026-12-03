"""What do real drafts that beat ADP have in common?

For every real team in every crawled league (not just the two replay seats),
describe the draft with things known on draft day (positions by round, how
far each pick was from ADP, rookies, years in the league, QB stacks, kicker
and defense timing...) and grade it on what the roster really scored (best
weekly lineup, weeks 1-14, no waivers), relative to the other teams in the
same league. Then for each pattern: how much better or worse teams with it
did, season by season, so a pattern that only worked in one year shows up as
luck.

  python research/many-leagues/patterns.py DATA_DIR OUT.json --seasons 2022,2023,2024,2025 [--attrs ATTRS.json]

ATTRS.json (player flags: missed time last season, rookie) comes from packages/projections data.
"""
import json, math, sys
from collections import defaultdict
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from common import season_score, slots_of
from replay import build_contexts, ctx_key

G = {}


def describe(d, ctx, rid, roster_idx, picks):
    """Draft-day features of one team's draft. picks: list of (pick_no, round, ctx_index, keeper)."""
    teams = d["teams"]
    f = {}
    pos = [ctx.pos[i] for _, _, i, _ in picks]
    rnd = [r for _, r, _, _ in picks]
    f["slot"] = min(p for p, _, _, _ in picks if True) if picks else 0
    f["slot_rel"] = (f["slot"] - 1) / max(1, teams - 1)  # 0 = first pick, 1 = last pick of round 1
    for R in (2, 4, 6):
        for P in ("QB", "RB", "WR", "TE"):
            f[f"{P}_r1_{R}"] = sum(1 for p, r in zip(pos, rnd) if p == P and r <= R)
    nr = max(rnd) if rnd else 15
    for P in ("QB", "TE", "K", "DEF"):
        rr = [r for p, r in zip(pos, rnd) if p == P]
        f[f"none_{P}"] = int(not rr)
        if P in ("QB", "TE"):
            f[f"first_{P}"] = min(rr) if rr else nr + 1  # never drafted one counts as "after the last round"
    f["kdef_before_last2"] = sum(1 for p, r in zip(pos, rnd) if p in ("K", "DEF") and r < nr - 1)
    f["n_RB"] = pos.count("RB")
    f["n_WR"] = pos.count("WR")
    f["n_QB"] = pos.count("QB")
    f["n_TE"] = pos.count("TE")
    # pick minus ADP: positive = got him later than the market (value), negative = reached
    def gap(lo, hi):
        g = [pk - ctx.adp[i] for pk, r, i, k in picks if lo <= r <= hi and not k and ctx.has_adp[i] and ctx.adp[i] < 300]
        return float(np.mean(g)) if g else 0.0
    f["value_r1_3"] = gap(1, 3)
    f["value_r4_8"] = gap(4, 8)
    f["value_r9_up"] = gap(9, 99)
    f["reaches_15plus"] = sum(1 for pk, r, i, k in picks if not k and ctx.has_adp[i] and pk - ctx.adp[i] < -15 and r <= 10)
    f["fallers_15plus"] = sum(1 for pk, r, i, k in picks if not k and ctx.has_adp[i] and pk - ctx.adp[i] > 15 and r <= 10)
    f["unranked_picks"] = sum(1 for pk, r, i, k in picks if not k and (not ctx.has_adp[i] or ctx.adp[i] > 250) and ctx.pos[i] not in ("K", "DEF"))
    yrs = [ctx.yrs[i] for _, r, i, _ in picks]
    f["rookies_r1_8"] = sum(1 for (_, r, i, _), y in zip(picks, yrs) if r <= 8 and y == 0 and ctx.pos[i] in ("RB", "WR", "TE", "QB"))
    f["rookies_r9_up"] = sum(1 for (_, r, i, _), y in zip(picks, yrs) if r >= 9 and y == 0 and ctx.pos[i] in ("RB", "WR", "TE", "QB"))
    f["vet_RB_r1_6"] = sum(1 for (_, r, i, _), y in zip(picks, yrs) if r <= 6 and ctx.pos[i] == "RB" and y >= 6)
    f["vet_WR_r1_6"] = sum(1 for (_, r, i, _), y in zip(picks, yrs) if r <= 6 and ctx.pos[i] == "WR" and y >= 9)
    f["young_r1_6"] = sum(1 for (_, r, i, _), y in zip(picks, yrs) if r <= 6 and 1 <= y <= 3 and ctx.pos[i] in ("RB", "WR", "TE"))
    teams_of = [G["team"][ctx.season].get(ctx.ids[i]) for _, _, i, _ in picks]
    qbs = {t for (_, r, i, _), t in zip(picks, teams_of) if ctx.pos[i] == "QB" and t}
    f["stack"] = sum(1 for (_, r, i, _), t in zip(picks, teams_of) if ctx.pos[i] in ("WR", "TE") and t in qbs)
    nfl = [t for t in teams_of if t]
    f["max_same_team"] = max((nfl.count(t) for t in set(nfl)), default=0)
    # handcuff: a second RB from the same NFL team as one of my RBs
    rbt = [t for (_, r, i, _), t in zip(picks, teams_of) if ctx.pos[i] == "RB" and t]
    f["handcuffs"] = len(rbt) - len(set(rbt))
    f["keepers"] = sum(1 for _, _, _, k in picks if k)
    att = G.get("attrs", {}).get(str(ctx.season), {})
    f["missed_time_r1_8"] = sum(1 for _, r, i, k in picks if r <= 8 and not k and att.get(ctx.ids[i], {}).get("missed"))
    return f


def work(d):
    ctx = G["ctx"][ctx_key(d)]
    slots = slots_of(d["roster_positions"])
    if d["teams"] * len(slots) > 200 or not ctx.values:
        return []
    idx, teams = ctx.idx, d["teams"]
    picks = defaultdict(list)
    for j, pid in enumerate(d["p"]):
        i = idx.get(pid)
        if i is None:
            continue
        picks[d["r"][j]].append((j + 1, j // teams + 1, i, d["k"][j]))
    if len(picks) != teams:
        return []
    score = {r: season_score(ctx, [i for _, _, i, _ in p], slots) for r, p in picks.items()}
    out = []
    for r, p in picks.items():
        others = [score[x] for x in picks if x != r]
        f = describe(d, ctx, r, None, p)
        f.update(season=d["season"], teams=teams, rec=d["rec"], keeper=int(d.get("league_type", 0) != 0),
                 score=score[r], vs_league=score[r] - float(np.mean(others)),
                 rank=sum(1 for o in others if o < score[r]) / len(others))
        out.append(f)
    return out


def analyze(rows, out_path):
    seasons = sorted({r["season"] for r in rows})
    feats = [k for k in rows[0] if k not in ("season", "teams", "rec", "keeper", "score", "vs_league", "rank", "slot")]
    res = {}
    # Standardise outcome within each league-size/season so effects are comparable: points vs league average.
    for f in feats:
        vals = np.array([r[f] for r in rows], float)
        # binary-ish split for readability: compare teams above vs at/below the median (or 0 for counts)
        per = {}
        for s in seasons:
            sel = [r for r in rows if r["season"] == s]
            x = np.array([r[f] for r in sel], float)
            y = np.array([r["vs_league"] for r in sel], float)
            if x.std() == 0:
                continue
            slope = float(np.polyfit((x - x.mean()) / x.std(), y, 1)[0])  # pts per 1 sd of the feature
            per[s] = slope
        if len(per) < len(seasons):
            continue
        v = np.array(list(per.values()))
        k = len(v)
        se = v.std(ddof=1) / math.sqrt(k)
        t = {2: 12.7, 3: 4.30, 4: 3.18, 5: 2.78}.get(k, 2.0)
        res[f] = {"pts_per_sd": float(v.mean()), "ci": [float(v.mean() - t * se), float(v.mean() + t * se)],
                  "by_season": {str(s): round(x, 1) for s, x in per.items()}, "same_sign_all": bool(np.all(v > 0) or np.all(v < 0)),
                  "mean": float(vals.mean()), "sd": float(vals.std())}
    json.dump({"n": len(rows), "effects": res}, open(out_path, "w"), indent=1)
    print(f"{len(rows)} real teams. Effect = points vs league average per 1 SD more of the pattern (season-by-season slopes).")
    for f, e in sorted(res.items(), key=lambda kv: -abs(kv[1]["pts_per_sd"])):
        flag = "CONSISTENT" if e["same_sign_all"] and (e["ci"][0] > 0 or e["ci"][1] < 0) else ("same sign" if e["same_sign_all"] else "")
        print(f"{f:20s} mean {e['mean']:6.2f} sd {e['sd']:5.2f}  {e['pts_per_sd']:+6.1f} pts/sd  CI [{e['ci'][0]:+.1f},{e['ci'][1]:+.1f}]  {e['by_season']}  {flag}")


def main():
    data_dir, out = sys.argv[1], sys.argv[2]
    seasons = [int(x) for x in sys.argv[sys.argv.index("--seasons") + 1].split(",")]
    raw, ctxs = build_contexts(data_dir, seasons)
    G["ctx"] = ctxs
    G["attrs"] = json.load(open(sys.argv[sys.argv.index("--attrs") + 1])) if "--attrs" in sys.argv else {}
    G["team"] = {s: {pid: p.get("team") for pid, p in raw[s][1].items()} for s in seasons}
    drafts = [d for s in seasons for d in raw[s][0]]
    rows = []
    with Pool(int(__import__("os").environ.get("PROCS", "4"))) as pool:
        for r in pool.imap_unordered(work, drafts, chunksize=16):
            rows.extend(r)
    json.dump(rows, open(out.replace(".json", "-teams.json"), "w"))
    analyze(rows, out)


if __name__ == "__main__":
    main()
