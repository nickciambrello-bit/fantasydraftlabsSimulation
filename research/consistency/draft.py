"""Does a consistency rating help the pre-draft (ADP-based) board?

  python -I research/consistency/draft.py research/many-leagues/data OUT_DIR [--max-per-season N]

Uses the many-league data (real Sleeper drafts 2020-2025 + every player's weekly points).
A player's rating comes from LAST season's weekly scores only (research/consistency/rating.py).

Part 1 (half-PPR, ADP top 180, QB/RB/WR/TE):
  a. Is consistency a lasting trait? Last season's rating vs this season's, players with 6+ games both years.
  b. Did steadier players beat their draft price (what players at their positional ADP rank scored in other seasons)?
     Season by season: a signal is only trusted if it points the same way in 5+ of 6 seasons.
Part 2 (all scoring formats): replay real drafts. Bots take one or two seats; every other manager makes his real pick.
  Every bot is compared with the current dossier bot (market:need = ADP price + lineup need) in the same seat, on
  season points (best weekly lineup, weeks 1-14) AND on weekly wins (all-play: the bot's weekly score vs every other
  team in that league that week), because consistency is supposed to win weeks, not points.
"""
import json, math, os, random, sys
from collections import defaultdict
from multiprocessing import Pool

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "../many-leagues"))
from common import WEEKS, Bot, Context, lineup_week, positional_curve, season_score, slots_of, summarize  # noqa: E402
from rating import cv_of, fit_expected, percentile_by_pos, residual  # noqa: E402
import replay as R  # noqa: E402

SEASONS = list(range(2020, 2026))
POS4 = ("QB", "RB", "WR", "TE")
REPLAY = [2022, 2023, 2024, 2025]  # the crawl found almost no Sleeper leagues before 2022
BASE = "market:need"
STRATS = ["adp", BASE, "cons0:need", "noise10:need", "cons10:need", "cons25:need", "consfit:need", "consraw10:need", "consrank50:need", "consfav:need", "consqb:need"]
G = {}


def prior_games(q, rec, pass_td):
    """Last season's weekly points (games where he scored or caught something) in this scoring."""
    if not q:
        return []
    return [w[0] + rec * w[1] + (pass_td - 4) * w[2] for w in q["wk"][:17] if w[0] or w[1]]


def season_games(ctx, i):
    return [v for v in ctx.wk[i] if v != 0]


def ratings_for(ctx, prev_players):
    """Steadiness residual (z within position), raw cv z, and 0-100 rating, from last season only."""
    n = len(ctx.ids)
    means, cvs = np.full(n, np.nan), np.full(n, np.nan)
    for i, pid in enumerate(ctx.ids):
        if ctx.pos[i] not in POS4:
            continue
        g = prior_games(prev_players.get(pid) if prev_players else None, ctx.rec, ctx.pass_td)
        means[i], cvs[i] = cv_of(g)
    fit = fit_expected(means, cvs, ctx.posarr)
    res = residual(means, cvs, ctx.posarr, fit)
    z, zr = np.zeros(n), np.zeros(n)
    for p in POS4:
        s = (ctx.posarr == p) & np.isfinite(res)
        if s.sum() > 5:
            z[s] = np.clip((res[s] - res[s].mean()) / res[s].std(), -2, 2)
        s2 = (ctx.posarr == p) & np.isfinite(cvs)
        if s2.sum() > 5:
            zr[s2] = np.clip(-(cvs[s2] - cvs[s2].mean()) / cvs[s2].std(), -2, 2)  # higher = steadier (lower cv)
    return z, zr, percentile_by_pos(res, ctx.posarr), means, cvs, res


# ---------------- part 1: season analysis ----------------
def half_ppr_contexts(raw):
    """One half-PPR context per season 2019-2025 (from the player files, so it does not depend on which leagues were crawled)."""
    cs = {S: Context(S, raw[S][1], 0.5, 4, False) for S in raw}
    for S, c in cs.items():
        c.set_market(positional_curve([o for k, o in cs.items() if k != S]))
    return cs


def season_study(raw):
    L = []
    rows = []
    hp = half_ppr_contexts(raw)
    for S in SEASONS:
        c = hp[S]
        z, zr, pct, pm, pcv, pres = ratings_for(c, raw[S - 1][1])
        # this season's own consistency (for stickiness), weeks 1-14
        tm, tcv = np.full(len(c.ids), np.nan), np.full(len(c.ids), np.nan)
        for i in range(len(c.ids)):
            if c.pos[i] in POS4:
                tm[i], tcv[i] = cv_of(season_games(c, i))
        tres = residual(tm, tcv, c.posarr, fit_expected(tm, tcv, c.posarr))
        m = c.values["market"]
        for i in range(len(c.ids)):
            if c.pos[i] not in POS4:
                continue
            rows.append(dict(season=S, pos=c.pos[i], adp=c.adp[i], has_adp=bool(c.has_adp[i]), market=m[i], actual=c.actual[i],
                             z=z[i], zr=zr[i], pct=pct[i], prev_cv=pcv[i], prev_res=pres[i], prev_mean=pm[i], this_cv=tcv[i], this_res=tres[i],
                             this_mean=tm[i]))
    import pandas as pd
    d = pd.DataFrame(rows)
    # a. stickiness
    L += ["## 1. Is consistency a lasting trait?", "",
          "Players with 6+ games in both seasons and 5+ points a game last season. Correlation between last season's number and this "
          "season's (1 = perfectly repeatable, 0 = pure luck). For comparison: how repeatable plain points per game are.", "",
          "| Position | Players | Points per game | Raw week-to-week swing (sd/avg) | Consistency rating (steadiness vs similar scorers) |",
          "|---|---|---|---|---|"]
    st = d[np.isfinite(d.prev_cv) & np.isfinite(d.this_cv) & (d.prev_mean >= 5)]
    for p in POS4 + ("All",):
        x = st if p == "All" else st[st.pos == p]
        L.append(f"| {p} | {len(x)} | {np.corrcoef(x.prev_mean, x.this_mean)[0, 1]:.2f} | {np.corrcoef(x.prev_cv, x.this_cv)[0, 1]:.2f} | "
                 f"{np.corrcoef(x.prev_res, x.this_res)[0, 1]:.2f} |")
    per = [np.corrcoef(x.prev_res, x.this_res)[0, 1] for _, x in st.groupby("season")]
    L += ["", "Consistency rating repeatability by season: " + ", ".join(f"{s}: {v:.2f}" for s, v in zip(sorted(st.season.unique()), per)), ""]

    # b. did steadier players beat their price?
    b = d[d.has_adp & (d.adp <= 180) & (d.market > 0)].copy()
    b["resid"] = (b.actual - b.market) / b.market.clip(lower=20)
    b["known"] = np.isfinite(b.prev_res)
    L += ["## 2. Did steadier players beat their draft price?", "",
          f"{int(b.known.sum())} drafted player-seasons (ADP top 180, half-PPR) with 6+ games last season. Result = points in weeks 1-14 "
          "compared with what players drafted at the same positional spot scored in other seasons (+10% = scored 10% more than his price).", "",
          "| Group (last season) | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | All |", "|---|---|---|---|---|---|---|---|"]
    bk = b[b.known].copy()
    bk["tier"] = bk.groupby(["season", "pos"]).prev_res.transform(lambda v: np.digitize(v.rank(pct=True), [1 / 3, 2 / 3]))
    bk["rtier"] = bk.groupby(["season", "pos"]).prev_cv.transform(lambda v: np.digitize((-v).rank(pct=True), [1 / 3, 2 / 3]))
    gaps = {}
    for col, lab in (("tier", "consistency rating"), ("rtier", "raw swing")):
        for t, name in ((2, "steadiest third"), (1, "middle third"), (0, "streakiest third")):
            x = bk[bk[col] == t]
            L.append(f"| {name} by {lab} | " + " | ".join(f"{x[x.season == s].resid.mean() * 100:+.0f}%" for s in SEASONS) + f" | {x.resid.mean() * 100:+.1f}% |")
        gap = [bk[(bk.season == s) & (bk[col] == 2)].resid.mean() - bk[(bk.season == s) & (bk[col] == 0)].resid.mean() for s in SEASONS]
        gaps[col] = gap
        L.append(f"| **steadiest minus streakiest ({lab})** | " + " | ".join(f"{g * 100:+.0f}" for g in gap) +
                 f" | {np.mean(gap) * 100:+.1f} (same sign {max(sum(g > 0 for g in gap), sum(g < 0 for g in gap))}/6) |")
    L += ["", "By position (steadiest minus streakiest third by consistency rating, all seasons):", "",
          "| Position | Gap | Seasons steadier did better |", "|---|---|---|"]
    for p in POS4:
        g = [bk[(bk.season == s) & (bk.pos == p) & (bk.tier == 2)].resid.mean() - bk[(bk.season == s) & (bk.pos == p) & (bk.tier == 0)].resid.mean()
             for s in SEASONS]
        L.append(f"| {p} | {np.nanmean(g) * 100:+.1f} | {sum(v > 0 for v in g)}/6 |")
    # LOSO slope of residual on z, for the "fitted" bot
    slopes = {}
    for S in SEASONS:
        o = bk[bk.season != S]
        slopes[S] = float(np.clip(np.polyfit(o.z, o.resid, 1)[0], -0.15, 0.15))
    L += ["", "Fitted price change per 1 sd of steadiness (fitted on the other seasons, used by the 'fitted' bot): " +
          ", ".join(f"{s}: {v * 100:+.1f}%" for s, v in slopes.items()), ""]
    # weekly-wins view: do steadier players at the same season total produce more 'useful' weeks?
    return L, slopes, d


# ---------------- part 2: replay ----------------
def add_values(ctxs, raw, slopes):
    for key, c in ctxs.items():
        S = key[0]
        if S not in SEASONS:
            continue
        z, zr, pct, *_ = ratings_for(c, raw[S - 1][1])
        m = c.values["market"]
        c.values["cons0"] = m * (1 + 0.0 * z)  # control: must equal the current board
        rz = np.random.default_rng(S).standard_normal(len(m)).clip(-2, 2)
        c.values["noise10"] = m * (1 + 0.10 * rz * (z != 0))  # control: same-size random nudges to the same players
        c.values["cons10"] = m * (1 + 0.10 * z)
        c.values["cons25"] = m * (1 + 0.25 * z)
        c.values["consfit"] = m * (1 + slopes.get(S, 0.0) * z)
        c.values["consqb"] = m * (1 + 0.10 * z * (c.posarr == "QB"))  # QB only: the one position where steadier beat price 5/6 seasons
        c.values["consraw10"] = m * (1 + 0.10 * zr)
        # "favor it over the formula": within each position, order 50/50 by ADP rank and consistency rank, priced on the market curve
        v = np.array(m)
        for pos in POS4:
            sel = [i for i in range(len(c.ids)) if c.pos[i] == pos and c.has_adp[i]]
            if not sel:
                continue
            prices = sorted((m[i] for i in sel), reverse=True)
            ra = np.argsort(np.argsort([c.adp[i] for i in sel]))
            rc = np.argsort(np.argsort([-pct[i] for i in sel]))
            order = np.argsort(0.5 * ra + 0.5 * rc, kind="stable")
            for k, j in enumerate(order):
                v[sel[j]] = prices[k]
        c.values["consrank50"] = v
        # strongest: +-40% at 2 sd, the "consistency first" board
        c.values["consfav"] = m * (1 + 0.20 * z)
        c.values["consfav"] = np.where(c.has_adp, c.values["consfav"], m)


def weekly_scores(ctx, roster, slots):
    ids = [i for i in roster if i is not None]
    poss = [ctx.pos[i] for i in ids]
    wk = ctx.wk[ids] if ids else np.zeros((0, WEEKS))
    return np.array([lineup_week(list(wk[:, w]), poss, slots) if ids else 0.0 for w in range(WEEKS)])


def work(args):
    li, d = args
    ctx = G["ctx"][R.ctx_key(d)]
    if d["season"] not in REPLAY:
        return None
    slots = slots_of(d["roster_positions"])
    if not ctx.values or d["teams"] * len(slots) > 200 or "cons10" not in ctx.values:
        return None
    rids = sorted(set(d["r"]))
    if len(rids) != d["teams"]:
        return None
    rng = random.Random(li)
    seats = rng.sample(rids, 2)
    out = []
    for r in seats:
        rec = {"season": d["season"]}
        for s in STRATS:
            bot = G["bots"].setdefault((R.ctx_key(d), s, d["teams"], tuple(slots)), Bot(ctx, s, slots, d["teams"], sd=G["sd"]))
            ro = R.replay(d, ctx, slots, r, bot)
            mine = weekly_scores(ctx, ro[r], slots)
            others = [weekly_scores(ctx, ro[x], slots) for x in rids if x != r]
            o = np.array(others)
            rec[s] = float(mine.sum())
            rec[s + "#allplay"] = float(((mine[None, :] > o) + 0.5 * (mine[None, :] == o)).mean())  # share of team-weeks beaten
            # simple H2H season: wins vs a random opponent each week (expected = all-play), plus weeks over the league median
            rec[s + "#median"] = float((mine > np.median(o, axis=0)).mean())
        out.append(rec)
    return out


def main():
    data_dir, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    maxn = int(sys.argv[sys.argv.index("--max-per-season") + 1]) if "--max-per-season" in sys.argv else 10**9
    raw, ctxs = R.build_contexts(data_dir, list(range(2019, 2026)))
    L1, slopes, d = season_study(raw)
    add_values(ctxs, raw, slopes)
    alld = [x for s in REPLAY for x in raw[s][0][:maxn]]
    sc = R.scatter(alld, ctxs)
    bands = [b for b in sc if b < 8]
    xs = np.array([b * 24 + 12 for b in bands]); ys = np.array([sc[b][1] for b in bands])
    b, a = np.polyfit(xs, ys, 1)
    G["sd"] = (max(1.0, float(a)), max(0.0, float(b)))
    G["ctx"], G["bots"] = ctxs, {}
    rows = []
    with Pool(int(os.environ.get("PROCS", "4"))) as pool:
        for k, r in enumerate(pool.imap_unordered(work, list(enumerate(alld)), chunksize=8)):
            if r:
                rows.extend(r)
            if k % 500 == 0:
                print(k, "/", len(alld), file=sys.stderr, flush=True)
    json.dump(rows, open(os.path.join(out, "replay-rows.json"), "w"))
    names = {"cons0:need": "Control: zero-strength (must be +0)", "noise10:need": "Control: random nudges, same size as light",
             "adp": "Plain ADP", BASE: "Current board (ADP price + lineup need)", "cons10:need": "+ consistency, light (up to +-20%)",
             "consfav:need": "+ consistency, strong (up to +-40%)", "cons25:need": "+ consistency, very strong (up to +-50%)",
             "consfit:need": "+ consistency, strength fitted on other seasons", "consraw10:need": "+ raw swing (sd/avg), light",
             "consqb:need": "+ consistency, light, QBs only", "consrank50:need": "Consistency first: order 50% ADP / 50% consistency"}
    L2 = ["## 3. Draft replay: real drafts, bot takes a seat", "",
          f"{len(rows):,} team-seasons from real Sleeper drafts 2022-2025 (2 seats per league). Points = best weekly lineup, weeks 1-14. "
          "All-play = share of the other teams' weekly scores the team beat (50% = average). Compared with the current board in the same seat.", "",
          "| Board | Points vs current | 95% range (by season) | Seasons better | All-play win % | All-play vs current (pts of %) | 95% range | Weeks over league median |",
          "|---|---|---|---|---|---|---|---|"]
    for s in STRATS:
        byp, bya = defaultdict(list), defaultdict(list)
        for r in rows:
            byp[r["season"]].append(r[s] - r[BASE])
            bya[r["season"]].append(100 * (r[s + "#allplay"] - r[BASE + "#allplay"]))
        sp, sa = summarize(byp), summarize(bya)
        better = sum(v > 0 for v in sp["by_season"].values())
        ap = np.mean([r[s + "#allplay"] for r in rows]) * 100
        med = np.mean([r[s + "#median"] for r in rows]) * 100
        L2.append(f"| {names[s]} | {sp['mean']:+.1f} | {sp['ci_season'][0]:+.1f} to {sp['ci_season'][1]:+.1f} | {'-' if s == BASE else f'{better}/4'} | "
                  f"{ap:.1f}% | {sa['mean']:+.2f} | {sa['ci_season'][0]:+.2f} to {sa['ci_season'][1]:+.2f} | {med:.1f}% |")
    L2 += ["", "Points vs current, by season: " + "; ".join(
        f"{names[s]}: " + ", ".join(f"{k} {v:+.0f}" for k, v in summarize({S: [r[s] - r[BASE] for r in rows if r['season'] == S] for S in REPLAY})["by_season"].items())
        for s in STRATS if s not in ("adp", BASE)), ""]
    text = "\n".join(["# Consistency rating: pre-draft test", ""] + L1 + L2) + "\n"
    open(os.path.join(out, "draft.md"), "w").write(text)
    print(text)


if __name__ == "__main__":
    main()
