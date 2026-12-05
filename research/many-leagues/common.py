"""Shared pieces for the many-league dossier backtest and the simulated leagues.

Everything a bot "knows" is a dossier: a value per player (how many points he
should score), plus optional extras (replacement level, roster need, chance he
lasts to the next pick, age discount, last season). Teams are graded on what
their players really scored: best weekly lineup, weeks 1-14, no waivers.
"""
import gzip, json, math, os
from collections import defaultdict

import numpy as np

WEEKS = 14
POSITIONS = ("QB", "RB", "WR", "TE", "K", "DEF")
FLEX = {"FLEX": {"RB", "WR", "TE"}, "SUPER_FLEX": {"QB", "RB", "WR", "TE"}, "REC_FLEX": {"WR", "TE"}, "WRRB_FLEX": {"WR", "RB"}}
# Years-in-league discount (Sleeper has no historical ages): the one adjustment that helped in all 4 JandO seasons.
AGE_MULT = {"RB": (6, 0.90), "WR": (9, 0.92), "TE": (10, 0.93), "QB": (14, 0.93)}


def load(data_dir, season):
    drafts = json.load(gzip.open(os.path.join(data_dir, f"drafts-{season}.json.gz"), "rt"))
    players = json.load(gzip.open(os.path.join(data_dir, f"players-{season}.json.gz"), "rt"))
    return drafts, players


def slots_of(rp):
    return [x for x in rp if x not in ("BN", "IR", "TAXI")]


def adp_keys(rec, sf):
    if sf:
        return ["adp_2qb", "adp_ppr", "adp_half_ppr", "adp_std"]
    if rec >= 1:
        return ["adp_ppr", "adp_half_ppr", "adp_std"]
    if rec >= 0.5:
        return ["adp_half_ppr", "adp_ppr", "adp_std"]
    return ["adp_std", "adp_half_ppr", "adp_ppr"]


class Context:
    """One season under one scoring system: points, ADP order and every dossier value."""

    def __init__(self, season, players, rec, pass_td, sf, yrs_offset=0, prev=None, own=None, attrs=None):
        self.season, self.rec, self.pass_td, self.sf = season, rec, pass_td, sf
        ids = [pid for pid, p in players.items() if p["pos"] in POSITIONS]
        self.ids = ids
        self.idx = {pid: i for i, pid in enumerate(ids)}
        n = len(ids)
        self.pos = [players[pid]["pos"] for pid in ids]
        self.name = [players[pid].get("name", pid) for pid in ids]
        self.posarr = np.array(self.pos)
        self.wk = np.zeros((n, WEEKS))
        self.proj = np.zeros(n)
        for i, pid in enumerate(ids):
            p = players[pid]
            te = 0.0
            for w in range(WEEKS):
                s, r, ptd = p["wk"][w]
                self.wk[i, w] = s + rec * r + (pass_td - 4) * ptd
            s, r, ptd = p["w13"]
            self.proj[i] = 17 * (s + rec * r + (pass_td - 4) * ptd)
        self.actual = self.wk.sum(1)
        # ADP order
        keys = adp_keys(rec, sf)
        # one ADP column for the whole season (mixing columns per player would scramble the order)
        cover = {k: sum(1 for pid in ids if players[pid]["adp"].get(k, 999) < 999) for k in keys}
        key = next((k for k in keys if cover[k] >= 150), max(keys, key=lambda k: cover[k]))
        self.adp_key = key
        raw = np.full(n, 999.0)
        for i, pid in enumerate(ids):
            a = players[pid]["adp"].get(key, 999)
            if a < 999:
                raw[i] = a
        order = np.argsort(raw, kind="stable")
        self.adp = np.full(n, 400.0)
        for r, i in enumerate(order):
            if raw[i] < 999:
                self.adp[i] = r + 1
        self.has_adp = raw < 999
        yrs = np.array([(players[pid].get("yrs") if players[pid].get("yrs") is not None else 0) for pid in ids], float)
        self.yrs_off = yrs_offset
        self.yrs = np.maximum(0, yrs + yrs_offset)
        self.prev_pg = np.full(n, np.nan)
        if prev:
            for i, pid in enumerate(ids):
                q = prev.get(pid)
                if q:
                    g = [w[0] + rec * w[1] + (pass_td - 4) * w[2] for w in q["wk"][:17] if w[0] or w[1]]
                    if len(g) >= 4:
                        self.prev_pg[i] = sum(g) / len(g)
        # Our own projections (packages/projections), made only from earlier seasons: {sleeper_id: [std, rec, pass_td]}
        # for a full season. Scaled to weeks 1-14 like everything else here.
        self.own = np.full(n, np.nan)
        if own:
            for i, pid in enumerate(ids):
                t = own.get(pid)
                if t:
                    self.own[i] = WEEKS / 17 * (t[0] + rec * t[1] + (pass_td - 4) * t[2])
        # Draft-day player flags + price factors fitted on OTHER seasons (research/many-leagues/patterns.md):
        # missed = veteran who played < 10 games last season; rookie.
        self.price_mult = np.ones(n)
        if attrs:
            for i, pid in enumerate(ids):
                a = attrs.get(pid)
                if not a:
                    continue
                if a["missed"]:
                    self.price_mult[i] *= a["f_missed"]
                if a["rookie"] and self.adp[i] > 84:
                    self.price_mult[i] *= a["f_rookie"]
                if "f_sig" in a:  # research/market-signals: last-season signal adjustment (fitted on other seasons)
                    self.price_mult[i] *= a["f_sig"]
        self.values = {}

    # --- dossier value columns ---
    def set_market(self, curve):
        """Market value: what a player at this positional ADP rank has scored in OTHER seasons (no hindsight)."""
        m = np.zeros(len(self.ids))
        for pos in POSITIONS:
            sel = [i for i in np.argsort(self.adp) if self.pos[i] == pos and self.has_adp[i]]
            c = curve.get(pos, [])
            for k, i in enumerate(sel):
                m[i] = c[k] if k < len(c) else (c[-1] if c else 0)
        self.values["market"] = m
        self.values["mktadj"] = m * self.price_mult
        self.values["proj"] = np.where((self.proj > 0) & (self.proj >= 0.5 * m) | ~self.has_adp | (self.adp > 250), self.proj, m)
        self.values["blend"] = 0.5 * self.values["proj"] + 0.5 * m
        self.values["oracle"] = self.actual.copy()
        if not np.all(np.isnan(self.own)):
            own = np.where(np.isnan(self.own), m, self.own)
            self.values["own"] = own
            for w in (0.25, 0.5, 0.75):
                self.values[f"ownblend{int(w * 100)}"] = w * own + (1 - w) * m
            # Rank blend: reorder players WITHIN a position by a mix of ADP rank and our rank, then price them with the
            # market's positional curve. Keeps the market's calibrated prices across positions; uses ours only to reorder.
            for w in (0.25, 0.5, 1.0):  # 1.0 = draft in the projection's own order within each position
                v = np.zeros(len(self.ids))
                for pos in POSITIONS:
                    sel = [i for i in range(len(self.ids)) if self.pos[i] == pos and self.has_adp[i]]
                    if not sel:
                        continue
                    ra = np.argsort(np.argsort([self.adp[i] for i in sel]))
                    ro = np.argsort(np.argsort([-own[i] for i in sel]))
                    order = np.argsort((1 - w) * ra + w * ro, kind="stable")
                    c = curve.get(pos, [])
                    for k, j in enumerate(order):
                        v[sel[j]] = c[k] if k < len(c) else (c[-1] if c else 0)
                self.values[f"ownrank{int(w * 100)}"] = v
                self.values[f"ownrank{int(w * 100)}adj"] = v * self.price_mult
        for base in ("market", "proj", "blend"):
            v = self.values[base]
            mult = np.ones(len(v))
            for pos, (y, f) in AGE_MULT.items():
                mult[(self.posarr == pos) & (self.yrs >= y)] = f
            self.values[base + "_age"] = v * mult
            pv = np.where(np.isnan(self.prev_pg) | (v <= 0), v, 0.75 * v + 0.25 * np.nan_to_num(self.prev_pg) * WEEKS)
            self.values[base + "_prev"] = pv
            self.values[base + "_prev_age"] = pv * mult


def positional_curve(contexts):
    """Average points by positional ADP rank (1st RB taken, 2nd RB taken, ...) for a list of seasons."""
    acc = defaultdict(lambda: defaultdict(list))
    for c in contexts:
        for pos in POSITIONS:
            sel = [i for i in np.argsort(c.adp) if c.pos[i] == pos and c.has_adp[i]]
            for k, i in enumerate(sel):
                acc[pos][k].append(c.actual[i])
    out = {}
    for pos, d in acc.items():
        raw = [np.mean(d[k]) for k in sorted(d)]
        # smooth (+-3 ranks) and force non-increasing so the curve is a clean price list
        sm = [np.mean(raw[max(0, k - 3): k + 4]) for k in range(len(raw))]
        for k in range(1, len(sm)):
            sm[k] = min(sm[k], sm[k - 1])
        out[pos] = sm
    return out


def lineup_week(vals, poss, slots):
    """Greedy best lineup for one week (dedicated slots first, then flex)."""
    order = sorted(range(len(vals)), key=lambda k: -vals[k])
    used = set()
    tot = 0.0
    for slot in [s for s in slots if s not in FLEX] + [s for s in slots if s in FLEX]:
        ok = FLEX.get(slot, {slot})
        for k in order:
            if k not in used and poss[k] in ok:
                used.add(k)
                tot += vals[k]
                break
    return tot


def season_score(ctx, roster, slots):
    ids = [i for i in roster if i is not None]
    if not ids:
        return 0.0
    poss = [ctx.pos[i] for i in ids]
    wk = ctx.wk[ids]
    return sum(lineup_week(list(wk[:, w]), poss, slots) for w in range(WEEKS))


def replacement(ctx, key, slots, teams):
    v = ctx.values[key]
    pool = [i for i in np.argsort(-v) if ctx.has_adp[i] or v[i] > 0]
    need = defaultdict(int)
    for s in slots:
        need[s] += teams
    taken = set()
    for sl in [s for s in need if s not in FLEX] + [s for s in need if s in FLEX]:
        ok = FLEX.get(sl, {sl})
        n = need[sl]
        for i in pool:
            if n == 0:
                break
            if i not in taken and ctx.pos[i] in ok:
                taken.add(i)
                n -= 1
    repl = {}
    for pos in POSITIONS:
        left = [v[i] for i in pool if i not in taken and ctx.pos[i] == pos]
        repl[pos] = left[0] if left else 0.0
    return repl


def starters_value(vorp_pos, slots):
    """Season-value lineup of a roster (list of (vorp, pos))."""
    order = sorted(vorp_pos, key=lambda x: -x[0])
    used = [False] * len(order)
    tot = 0.0
    for slot in [s for s in slots if s not in FLEX] + [s for s in slots if s in FLEX]:
        ok = FLEX.get(slot, {slot})
        for k, (v, p) in enumerate(order):
            if not used[k] and p in ok:
                used[k] = True
                tot += v
                break
    return tot


def p_avail(adp, cur, nxt, sd_base, sd_slope):
    sd = sd_base + sd_slope * adp
    cdf = lambda x: 0.5 * (1 + math.erf((x - adp) / (sd * math.sqrt(2))))
    there_now = 1 - cdf(cur)
    if there_now <= 1e-6:
        return 0.0
    return max(0.0, min(1.0, (1 - cdf(nxt)) / there_now))


class Bot:
    """A drafter that follows one dossier.

    strategy: "adp" or "<value key>:<method>" where method is vorp | need | vona.
    Optional roster rules (for the strategy tests): zero_rb, robust_rb, early_qb, late_qb, early_te.
    """

    def __init__(self, ctx, strategy, slots, teams, sd=(12.0, 0.07), rule=None):
        self.ctx, self.strategy, self.slots, self.teams, self.sd, self.rule = ctx, strategy, slots, teams, sd, rule
        if strategy != "adp":
            self.key, self.method = strategy.split(":")
            self.v = ctx.values[self.key]
            self.repl = replacement(ctx, self.key, slots, teams)
            self.vorp = np.array([max(0.0, self.v[i] - self.repl[ctx.pos[i]]) for i in range(len(ctx.ids))])
            self.rank = np.lexsort((ctx.adp, -self.vorp))  # ties (e.g. everyone at replacement level) broken by ADP
        self.adp_rank = np.argsort(ctx.adp)

    def allowed(self, i, have, rnd, rounds_left, need_kd):
        pos = self.ctx.pos[i]
        if pos in ("K", "DEF"):
            return False
        if have[pos] >= {"QB": 3 if "SUPER_FLEX" in self.slots else 2, "TE": 2}.get(pos, 99):
            return False
        r = self.rule
        if r == "zero_rb" and pos == "RB" and rnd <= 4:
            return False
        if r == "late_qb" and pos == "QB" and rnd <= 7:
            return False
        if r == "robust_rb" and rnd <= 2 and pos != "RB":
            return False
        if r == "early_qb" and rnd == 3 and have["QB"] == 0 and pos != "QB":
            return False
        if r == "early_te" and rnd == 3 and have["TE"] == 0 and pos != "TE":
            return False
        if r == "hero_rb" and rnd <= 6 and pos == "RB" and have["RB"] >= 1:
            return False
        return True

    def pick(self, mine, gone, pick_no, rnd, nrounds, my_next):
        ctx = self.ctx
        have = defaultdict(int)
        for i in mine:
            have[ctx.pos[i]] += 1
        rounds_left = nrounds - rnd
        need_kd = [x for x in ("K", "DEF") if have[x] == 0 and x in self.slots]
        if rounds_left < len(need_kd):
            pos = need_kd[0]
            best = None
            for i in self.adp_rank:
                if i not in gone and ctx.pos[i] == pos:
                    return i
            return best
        if self.strategy == "adp":
            for i in self.adp_rank:
                if i not in gone and self.allowed(i, have, rnd, rounds_left, need_kd):
                    return i
            return None
        top = []
        for i in self.rank:
            if i not in gone and self.allowed(i, have, rnd, rounds_left, need_kd):
                top.append(i)
                if len(top) >= 12:
                    break
        if not top:
            return None
        if self.method == "vorp":
            return top[0]
        base_list = [(self.vorp[i], ctx.pos[i]) for i in mine]
        base = starters_value(base_list, self.slots)
        cache = {}

        def marginal(i):
            if i not in cache:
                gain = starters_value(base_list + [(self.vorp[i], ctx.pos[i])], self.slots) - base
                cache[i] = gain + 0.3 * (self.vorp[i] - gain)
            return cache[i]

        if self.method == "need" or my_next is None:
            return max(top, key=marginal)
        by_pos = defaultdict(list)
        for i in top:
            by_pos[ctx.pos[i]].append(i)

        def expected_next(i):
            e, none_left = 0.0, 1.0
            for j in by_pos[ctx.pos[i]]:
                if j == i:
                    continue
                pa = p_avail(ctx.adp[j], pick_no, my_next, *self.sd)
                e += none_left * pa * marginal(j)
                none_left *= 1 - pa
            return e

        return max(top, key=lambda i: marginal(i) + 0.5 * (marginal(i) - expected_next(i)))


def summarize(diffs_by_season):
    """Mean effect with two 95% intervals: naive (every league independent) and
    season-clustered (each season's player outcomes are shared by all its leagues)."""
    allv = np.concatenate([np.asarray(v) for v in diffs_by_season.values() if len(v)])
    mean = float(allv.mean())
    se_naive = float(allv.std(ddof=1) / math.sqrt(len(allv)))
    sm = np.array([np.mean(v) for v in diffs_by_season.values() if len(v)])
    k = len(sm)
    tcrit = {1: 12.7, 2: 4.30, 3: 3.18, 4: 2.78, 5: 2.57, 6: 2.45, 7: 2.36, 8: 2.31}.get(k - 1, 2.0)
    se_cl = float(sm.std(ddof=1) / math.sqrt(k)) if k > 1 else float("nan")
    return {
        "n": int(len(allv)), "mean": mean,
        "ci_naive": [mean - 1.96 * se_naive, mean + 1.96 * se_naive],
        "season_mean": float(sm.mean()), "ci_season": [float(sm.mean() - tcrit * se_cl), float(sm.mean() + tcrit * se_cl)],
        "by_season": {str(s): round(float(np.mean(v)), 1) for s, v in diffs_by_season.items() if len(v)},
        "win_rate": float((allv > 0).mean()),
    }
