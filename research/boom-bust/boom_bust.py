"""Boom and bust odds for draft picks, and do risk tags (age, injury history, new team, new head coach) change them?

  python -I research/boom-bust/boom_bust.py SEASON_PREDS.csv OUT_DIR

SEASON_PREDS.csv comes from packages/projections/scripts/backtest_season.py --first 2019 (it carries Sleeper ADP).
Writes:
  OUT_DIR/boom-bust.md          results (copied into docs/backtests/boom-bust.md)
  OUT_DIR/boom-bust.json        the odds table the app ships (packages/engine/data/boom-bust.json)
  OUT_DIR/attrs-tags.json       per-season player factors for research/many-leagues/replay.py --attrs (draft test)
  OUT_DIR/attrs-upside.json     same, but ranking by boom-minus-bust odds

Definitions (half-PPR, full regular season, so missed games count against a player):
  boom = a top-12 finish at his position (top-6 for QB and TE, where leagues start one)
  bust = under half of his draft-spot price (what players drafted at his positional ADP rank scored in OTHER seasons)
Base odds = by position and positional ADP rank only (logistic fit on log rank), always fitted on other seasons.
A tag counts only if tagged players boomed / busted more (or less) than their base odds said in 5+ of 6 seasons.
"""
import json, os, sys, warnings

import numpy as np
import pandas as pd

warnings.filterwarnings("ignore")
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "../../packages/projections/scripts"))
sys.path.insert(0, os.path.join(HERE, "../../packages/projections"))
from backtest_season import market_curve  # noqa: E402
from fdl_proj.dataset import build_table  # noqa: E402
from sklearn.linear_model import LogisticRegression  # noqa: E402

SEASONS = list(range(2020, 2026))
MAX_ADP = 180
BOOM_TOP = {"QB": 6, "RB": 12, "WR": 12, "TE": 6}
POS = ("QB", "RB", "WR", "TE")
# Age where the tag starts (age on Sept 1). Typical decline ages; the test below decides whether they matter.
OLD = {"QB": 35, "RB": 28, "WR": 30, "TE": 30}
TAGS = ["age", "injury_history", "new_team", "new_coach", "short_season", "rookie"]


def season_games(s):
    return 16 if s <= 2020 else 17


def load(preds_csv):
    p = pd.read_csv(preds_csv, dtype={"sleeper_id": str})
    p = p[p.position.isin(POS)].copy()
    # positional finish among everyone who played (not just drafted players)
    p["finish"] = p.groupby(["season", "position"]).actual_half.rank(ascending=False, method="first")
    p = p[(p.season >= SEASONS[0]) & (p.adp <= MAX_ADP)].copy()
    p["market"] = market_curve(p)
    p = p[p.market.notna()].copy()
    p["prk"] = p.groupby(["season", "position"]).adp.rank(method="first")
    p["boom"] = (p.finish <= p.position.map(BOOM_TOP)).astype(int)
    p["bust"] = (p.actual_half < 0.5 * p.market).astype(int)
    rows, _, _, _ = build_table(2015, 2025, 2012)
    f = rows[["season", "gsis_id", "rookie", "g1", "g2", "g3", "same1", "coach_change", "rookie_year", "entry_year"]].copy()
    p = p.merge(f, on=["season", "gsis_id"], how="left")
    first = pd.to_numeric(p.rookie_year.fillna(p.entry_year), errors="coerce")
    p["rookie"] = p.rookie.fillna(0)
    p["tag_age"] = (p.age >= p.position.map(OLD)).astype(int)
    # injury history: missed 3+ games in at least 2 of his last 3 seasons in the league
    miss = 0
    for k in (1, 2, 3):
        in_league = first <= (p.season - k)
        missed = (p.season - k).map(season_games) - p[f"g{k}"].fillna(0)
        miss = miss + ((missed >= 3) & in_league).astype(int)
    p["tag_injury_history"] = ((miss >= 2) & (p.rookie == 0)).astype(int)
    p["tag_new_team"] = ((p.same1 == 0) & (p.rookie == 0) & (p.g1 > 0)).astype(int)
    p["tag_new_coach"] = (p.coach_change == 1).astype(int)
    p["tag_short_season"] = ((p.rookie == 0) & (p.g1 < 10)).astype(int)  # already on the board (price fix)
    p["tag_rookie"] = (p.rookie == 1).astype(int)
    return p.reset_index(drop=True), rows


def fit_base(train, target):
    """Per position: logistic regression of the outcome on log(positional ADP rank)."""
    m = {}
    for pos in POS:
        d = train[train.position == pos]
        lr = LogisticRegression(C=10.0).fit(np.log(d[["prk"]].values), d[target].values)
        m[pos] = (float(lr.intercept_[0]), float(lr.coef_[0][0]))
    return m


def base_prob(m, pos, prk):
    a, b = m[pos]
    return 1 / (1 + np.exp(-(a + b * np.log(prk))))


def loso_base(p):
    for t in ("boom", "bust"):
        p[f"base_{t}"] = np.nan
        for S in SEASONS:
            m = fit_base(p[p.season != S], t)
            sel = p.season == S
            p.loc[sel, f"base_{t}"] = [base_prob(m, q, r) for q, r in zip(p.loc[sel, "position"], p.loc[sel, "prk"])]
    return p


def logit(x):
    x = np.clip(x, 1e-4, 1 - 1e-4)
    return np.log(x / (1 - x))


def tag_shift(d, t, tag):
    """Log-odds shift for tagged players vs their base odds (one-parameter logistic fit with the base as offset)."""
    x = d[d[f"tag_{tag}"] == 1]
    if len(x) < 15:
        return 0.0
    off, y = logit(x[f"base_{t}"].values), x[t].values
    s = 0.0
    for _ in range(50):  # Newton steps
        pr = 1 / (1 + np.exp(-(off + s)))
        g, h = (y - pr).sum(), (pr * (1 - pr)).sum()
        s += g / max(h, 1e-6)
    return float(np.clip(s, -1.5, 1.5))


def brier(y, q):
    return float(np.mean((np.asarray(q) - np.asarray(y)) ** 2))


def main():
    preds, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    p, rows = load(preds)
    p = loso_base(p)
    L = []
    L += ["# Boom and bust odds, and do risk tags change them?", "",
          f"{len(p)} player-seasons with Sleeper ADP 1-{MAX_ADP}, {SEASONS[0]}-{SEASONS[-1]} (half-PPR, full regular season).",
          "Boom = top-12 finish at his position (top-6 for QB and TE). Bust = under half of his draft-spot price "
          "(what players at his positional ADP rank scored in other seasons). Base odds use only position and ADP rank, "
          "fitted on the other seasons.", ""]
    # ---- 1. base odds: calibration ----
    L += ["## 1. Base odds from draft position (held-out seasons)", "",
          "| Outcome | Average odds | Happened | Brier (lower = better) | Brier of one flat rate | Calibration: predicted -> actual by fifths |",
          "|---|---|---|---|---|---|"]
    for t in ("boom", "bust"):
        flat = np.zeros(len(p))
        for S in SEASONS:
            flat[(p.season == S).values] = p[p.season != S][t].mean()
        q = pd.qcut(p[f"base_{t}"].rank(method="first"), 5, labels=False)
        cal = " / ".join(f"{p[f'base_{t}'][q == k].mean():.0%}->{p[t][q == k].mean():.0%}" for k in range(5))
        L.append(f"| {t} | {p[f'base_{t}'].mean():.1%} | {p[t].mean():.1%} | {brier(p[t], p[f'base_{t}']):.4f} | {brier(p[t], flat):.4f} | {cal} |")
    L += ["", "Base odds by position and positional ADP rank (all seasons pooled):", "",
          "| Position | Rank | Boom | Bust |", "|---|---|---|---|"]
    full = {t: fit_base(p, t) for t in ("boom", "bust")}
    for pos in POS:
        for r in ((1, 3, 6, 12, 18, 24) if pos in ("QB", "TE") else (1, 6, 12, 24, 36, 48, 60)):
            L.append(f"| {pos} | {pos}{r} | {base_prob(full['boom'], pos, r):.0%} | {base_prob(full['bust'], pos, r):.0%} |")

    # ---- 2. tags ----
    L += ["", "## 2. Risk tags: tagged players vs their base odds, season by season", "",
          "Gap = actual rate minus base odds for tagged players (percentage points). A tag counts if the gap has the same sign "
          "in 5+ of 6 seasons.", "",
          "| Tag | Players | Boom gap (avg) | Boom gap by season | Same sign | Bust gap (avg) | Bust gap by season | Same sign |",
          "|---|---|---|---|---|---|---|---|"]
    keep = {}
    for tag in TAGS:
        x = p[p[f"tag_{tag}"] == 1]
        cells = [tag.replace("_", " "), str(len(x))]
        for t in ("boom", "bust"):
            per = [x[x.season == S][t].mean() - x[x.season == S][f"base_{t}"].mean() for S in SEASONS if (x.season == S).sum() >= 3]
            avg = x[t].mean() - x[f"base_{t}"].mean()
            same = sum(np.sign(v) == np.sign(avg) for v in per)
            cells += [f"{avg * 100:+.1f}", " / ".join(f"{v * 100:+.0f}" for v in per), f"{same}/{len(per)}"]
            if same >= 5 and len(per) >= 6:
                keep.setdefault(tag, []).append(t)
        L.append("| " + " | ".join(cells) + " |")
    L += ["", "Tags that held (5+ of 6 seasons): " + (", ".join(f"{k} ({'/'.join(v)})" for k, v in keep.items()) or "none"), ""]

    # ---- 3. does adding the consistent tags improve held-out odds? ----
    L += ["## 3. Held-out test: base odds vs base odds + tags", "",
          "For each season, tag shifts are fitted on the other five seasons (all tags, and only the tags that held), then scored "
          "on the held-out season.", "", "| Outcome | Base Brier | + all tags | + tags that held | Seasons better (all / held) |", "|---|---|---|---|---|"]
    for t in ("boom", "bust"):
        res = {"base": [], "all": [], "held": []}
        for S in SEASONS:
            tr, te = p[p.season != S], p[p.season == S]
            off = logit(te[f"base_{t}"].values)
            add_all, add_held = np.zeros(len(te)), np.zeros(len(te))
            for tag in TAGS:
                s = tag_shift(tr, t, tag)
                m = te[f"tag_{tag}"].values
                add_all += s * m
                if t in keep.get(tag, []):
                    add_held += s * m
            res["base"].append(brier(te[t], te[f"base_{t}"]))
            res["all"].append(brier(te[t], 1 / (1 + np.exp(-(off + add_all)))))
            res["held"].append(brier(te[t], 1 / (1 + np.exp(-(off + add_held)))))
        b, a, h = (np.mean(res[k]) for k in ("base", "all", "held"))
        wa = sum(x < y for x, y in zip(res["all"], res["base"]))
        wh = sum(x < y for x, y in zip(res["held"], res["base"]))
        L.append(f"| {t} | {b:.4f} | {a:.4f} | {h:.4f} | {wa}/6 / {wh}/6 |")

    # ---- 4. the table the app ships (all seasons) ----
    shifts = {t: {tag: round(tag_shift(p, t, tag), 3) for tag in TAGS} for t in ("boom", "bust")}
    rates = {tag: {"n": int(p[f"tag_{tag}"].sum()),
                   "boom": round(float(p[p[f"tag_{tag}"] == 1].boom.mean()), 3), "boom_base": round(float(p[p[f"tag_{tag}"] == 1].base_boom.mean()), 3),
                   "bust": round(float(p[p[f"tag_{tag}"] == 1].bust.mean()), 3), "bust_base": round(float(p[p[f"tag_{tag}"] == 1].base_bust.mean()), 3)}
             for tag in TAGS}
    ship = {
        "version": 1,
        "about": ("Season boom/bust odds by position and positional draft rank (research/boom-bust/boom_bust.py, "
                  "docs/backtests/boom-bust.md). boom = top-12 finish (top-6 QB/TE); bust = under half the points players "
                  "drafted at that spot usually score. p = 1 / (1 + exp(-(a + b*ln(rank)))). Tag 'held' lists outcomes where "
                  "the tag pointed the same way in 5+ of 6 seasons; only those shift the odds (by 'shift' in log-odds)."),
        "seasons": [SEASONS[0], SEASONS[-1]], "n": int(len(p)), "boom_top": BOOM_TOP, "old_age": OLD,
        "base": {t: {pos: {"a": round(full[t][pos][0], 4), "b": round(full[t][pos][1], 4)} for pos in POS} for t in ("boom", "bust")},
        "tags": {tag: {"held": keep.get(tag, []), "shift": {t: shifts[t][tag] for t in ("boom", "bust")}, "history": rates[tag]} for tag in TAGS},
    }
    json.dump(ship, open(os.path.join(out, "boom-bust.json"), "w"), indent=1)

    # ---- 5. attrs for the draft replay (factors fitted on OTHER seasons) ----
    p["ratio"] = (p.actual_half - p.market) / p.market.clip(lower=20)
    p["late_rookie"] = (p.rookie == 1) & (p.adp > 84)
    tagsA, upside = {}, {}
    for S in SEASONS:
        o = p[p.season != S]
        fm = 1 + o[o.tag_short_season == 1].ratio.mean()
        fr = 1 + o[o.late_rookie].ratio.mean()
        # price factor per tag = mean residual ratio of tagged players in other seasons (minus the existing fixes' groups)
        fac = {}
        for tag in ("age", "injury_history", "new_team", "new_coach"):
            x = o[(o[f"tag_{tag}"] == 1) & (o.tag_short_season == 0)]
            fac[tag] = float(np.clip(1 + x.ratio.mean(), 0.8, 1.2)) if len(x) >= 15 else 1.0
        sh = {t: {tag: tag_shift(o, t, tag) for tag in TAGS} for t in ("boom", "bust")}
        allrows = rows[rows.season == S].copy()
        allrows["sid"] = pd.to_numeric(allrows.sleeper_id, errors="coerce").astype("Int64").astype(str)
        te = p[p.season == S].set_index("gsis_id")
        d1, d2 = {}, {}
        for sid, gid, rk, g1 in zip(allrows.sid, allrows.gsis_id, allrows.rookie, allrows.g1):
            if sid == "<NA>":
                continue
            base = {"missed": int(rk == 0 and g1 < 10), "rookie": int(rk == 1), "f_missed": round(fm, 3), "f_rookie": round(fr, 3)}
            a, b = dict(base), dict(base)
            if gid in te.index:
                r = te.loc[gid]
                if isinstance(r, pd.DataFrame):
                    r = r.iloc[0]
                f = 1.0
                for tag, v in fac.items():
                    if r[f"tag_{tag}"] == 1:
                        f *= v
                a["f_sig"] = round(f, 3)
                # upside: shift odds by the tags, value * (1 + 0.5 * (boom change - bust change))
                ob, ou = logit(r.base_boom), logit(r.base_bust)
                for tag in TAGS:
                    if r[f"tag_{tag}"] == 1 and tag not in ("short_season", "rookie"):
                        ob += sh["boom"][tag]
                        ou += sh["bust"][tag]
                nb, nu = 1 / (1 + np.exp(-ob)), 1 / (1 + np.exp(-ou))
                b["f_sig"] = round(float(1 + 0.5 * ((nb - r.base_boom) - (nu - r.base_bust))), 3)
            d1[sid], d2[sid] = a, b
        tagsA[str(S)], upside[str(S)] = d1, d2
    json.dump(tagsA, open(os.path.join(out, "attrs-tags.json"), "w"))
    json.dump(upside, open(os.path.join(out, "attrs-upside.json"), "w"))
    L += ["", "## 4. Shipped table", "", "Log-odds shifts (all seasons) per tag; only 'held' outcomes are applied in the app:", "",
          "| Tag | Boom shift | Bust shift | Held | Tagged boom (base) | Tagged bust (base) |", "|---|---|---|---|---|---|"]
    for tag in TAGS:
        r = rates[tag]
        L.append(f"| {tag.replace('_', ' ')} | {shifts['boom'][tag]:+.2f} | {shifts['bust'][tag]:+.2f} | {', '.join(keep.get(tag, [])) or '-'} | "
                 f"{r['boom']:.0%} ({r['boom_base']:.0%}) | {r['bust']:.0%} ({r['bust_base']:.0%}) |")
    open(os.path.join(out, "boom-bust.md"), "w").write("\n".join(L) + "\n")
    print("\n".join(L))


if __name__ == "__main__":
    main()
