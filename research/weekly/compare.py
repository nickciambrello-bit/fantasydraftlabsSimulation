"""Weekly projections head-to-head: ours vs Sleeper's vs a blend, graded on real scores.

  python research/weekly/compare.py OURS.csv SLEEPER.csv SNAPS_DIR PLAYERS.csv OUT.md ENGINE.json [RATIOS.json [THIS_SEASON.csv]]

OURS.csv     packages/projections/scripts/backtest_weekly.py -> weekly-preds-all.csv
             (every week 2021-2025 projected from earlier weeks + pregame info only)
SLEEPER.csv  research/weekly/fetch_sleeper.py (Sleeper's stored weekly projections;
             raw Sleeper numbers stay on the machine that ran it, never in the repo)
SNAPS_DIR    nflverse snap_counts_{season}.csv files (for the "edited after the game?" check)
PLAYERS.csv  nflverse players.csv (pfr id -> gsis id)

Everything is half-PPR (4-pt passing TD, -2 INT, -2 fumble lost). Blend weights
and floor/ceiling tables are always fitted on the OTHER seasons (leave one
season out), so every number below is out of sample.
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
import pandas as pd

POS = ("QB", "RB", "WR", "TE")
SEASONS = range(2021, 2026)
BANDS = (0, 6, 9, 12, 15, 18, 22, 99)
QS = (0.1, 0.25, 0.5, 0.75, 0.9)
# What the app does today: Sleeper's projection x this per-position fact-check correction (engine PROJECTION_SCALE).
APP_SCALE = {"WR": 0.955}


def sleeper_half(s: pd.DataFrame) -> pd.Series:
    return (0.04 * s.s_pass_yd + 4 * s.s_pass_td - 2 * s.s_pass_int + 0.1 * s.s_rush_yd + 6 * s.s_rush_td
            + 0.1 * s.s_rec_yd + 6 * s.s_rec_td - 2 * s.s_fum_lost + 0.5 * s.s_rec)


def load(ours_path, sl_path):
    o = pd.read_csv(ours_path, dtype={"sleeper_id": str})
    s = pd.read_csv(sl_path, dtype={"sleeper_id": str})
    s["sl"] = sleeper_half(s)
    m = o.merge(s[["season", "week", "sleeper_id", "sl"]], on=["season", "week", "sleeper_id"], how="inner")
    m["app"] = m["sl"] * m["position"].map(APP_SCALE).fillna(1.0)
    m["actual0"] = m["actual"].fillna(0.0)
    return m


def fit_weights(tr: pd.DataFrame) -> dict:
    ws = np.linspace(0, 1, 21)
    out = {}
    for p, x in tr.groupby("position"):
        out[p] = float(min(ws, key=lambda w: ((w * x.model + (1 - w) * x.app - x.actual) ** 2).mean()))
    return out


def blend(df: pd.DataFrame, w: dict) -> pd.Series:
    """Weighted average of ours and Sleeper's (as the app scores it). Same rule as the engine's blendWeekPoints."""
    k = df["position"].map(w).fillna(0)
    b = k * df["model"] + (1 - k) * df["app"]
    # Sleeper near zero = Sleeper knows he isn't playing (or barely): keep Sleeper's number
    return np.where(df["app"] < 0.5, df["app"], b)


def band_of(v):
    return np.digitize(v, BANDS[1:-1])


def fit_ratio_table(tr: pd.DataFrame, base: str) -> dict:
    """Quantiles of actual / projection, by position and projection band (ratios work for any scoring)."""
    out = {}
    for p, x in tr.groupby("position"):
        rows = []
        for b in range(len(BANDS) - 1):
            y = x[band_of(x[base]) == b]
            r = (y["actual"] / y[base].clip(lower=1)).clip(-0.5, 6)
            rows.append({"from": BANDS[b], "to": BANDS[b + 1], "n": int(len(y)),
                         "q": [round(float(r.quantile(q)), 4) for q in np.linspace(0, 1, 101)] if len(y) else None})
        out[p] = rows
    return out


def apply_ratio(df, base, table, q):
    out = np.full(len(df), np.nan)
    for i, (p, v) in enumerate(zip(df["position"].values, df[base].values)):
        rows = table.get(p)
        if not rows:
            continue
        row = rows[min(band_of(v), len(rows) - 1)]
        if row["n"] < 100:  # thin band: borrow the nearest band with data
            row = max(rows, key=lambda r: (r["n"] >= 100, -abs((r["from"] + r["to"]) / 2 - v)))
        out[i] = v * np.interp(q * 100, np.arange(101), row["q"])
    return out


def below(y, p):
    """Share of games under the line, ties (e.g. 0 points on a floor of 0) counted half."""
    return float((y < p).mean() + 0.5 * (y == p).mean())


def pinball(y, p, q):
    d = y - p
    return float(np.mean(np.maximum(q * d, (q - 1) * d)))


def pair_accuracy(g: pd.DataFrame, cols) -> dict:
    """Same position, same week, both projected 6+: how often the higher projection scored more."""
    res = {c: [0, 0] for c in cols}
    for _, x in g[g["sl"] >= 6].groupby(["season", "week", "position"]):
        a = x["actual"].values
        if len(a) < 2:
            continue
        i, j = np.triu_indices(len(a), 1)
        win = np.sign(a[i] - a[j])
        keep = win != 0
        for c in cols:
            v = x[c].values
            res[c][0] += int(((np.sign(v[i] - v[j]) == win) & keep).sum())
            res[c][1] += int(keep.sum())
    return {c: a / b for c, (a, b) in res.items()}


def leak_check(m, snaps_dir, players_path):
    pl = pd.read_csv(players_path, usecols=["gsis_id", "pfr_id"], low_memory=False).dropna()
    sn = pd.concat([pd.read_csv(f"{snaps_dir}/snap_{y}.csv") for y in SEASONS])
    sn = sn[sn.game_type == "REG"].merge(pl, left_on="pfr_player_id", right_on="pfr_id")[["season", "week", "gsis_id", "offense_pct"]]
    sn = sn.sort_values(["gsis_id", "season", "week"])
    sn["prior"] = sn.groupby(["gsis_id", "season"])["offense_pct"].transform(lambda x: x.shift(1).rolling(3, min_periods=2).mean())
    x = m.merge(sn, on=["season", "week", "gsis_id"]).sort_values(["gsis_id", "season", "week"])
    for c in ("sl", "model"):
        x["prev_" + c] = x.groupby(["gsis_id", "season"])[c].shift(1)
    x = x[x.played & (x.prior >= 0.6) & (x.prev_sl >= 5) & (x.prev_model >= 5)].copy()
    x["exit"] = x.offense_pct < 0.5 * x.prior
    x["boom"] = x.actual >= 2 * x.prev_sl
    out = {}
    for flag in ("exit", "boom"):
        for v in (False, True):
            y = x[x[flag] == v]
            out[f"{flag}={v}"] = {"n": int(len(y)), "sleeper": float((y.sl / y.prev_sl).mean()), "ours": float((y.model / y.prev_model).mean())}
    return out


def holdout(path, slp, w, table):
    o = pd.read_csv(path, dtype={"sleeper_id": str})
    o = o[o["sleeper_id"].notna()]
    o["inj"] = o["inj"].fillna(0)
    o["actual"] = o["actual"].where(o["played"])
    s = pd.read_csv(slp, dtype={"sleeper_id": str})
    s["sl"] = sleeper_half(s)
    m = o.merge(s[["season", "week", "sleeper_id", "sl"]], on=["season", "week", "sleeper_id"])
    m["app"] = m["sl"] * m["position"].map(APP_SCALE).fillna(1.0)
    g = m[m.played & (m.inj < 3) & ((m.model >= 4) | (m.sl >= 4)) & m.actual.notna()].copy()
    if g.empty:
        return []
    g["blend"] = blend(g, w)
    season, wk = int(g.season.max()), int(g.week.max())
    L = ["", f"## 6. Fresh test: {season} weeks 1-{wk}", "",
         f"{len(g):,} player-weeks no model, weight or range was fitted on (our weekly model trained on {season - 4}-{season - 1}; "
         "blend weights and ranges from 2021-2025).", "",
         "| Projection | RMSE | Mean miss | Correlation |", "|---|---|---|---|"]
    for c, n in (("app", "Sleeper as the app uses it today"), ("model", "Ours"), ("blend", "**Blend**")):
        e = g[c] - g.actual
        L.append(f"| {n} | {np.sqrt((e ** 2).mean()):.3f} | {e.abs().mean():.3f} | {np.corrcoef(g[c], g.actual)[0, 1]:.4f} |")
    pa = pair_accuracy(g, ["app", "blend"])
    L += ["", f"Start/sit pairs right: app today {pa['app'] * 100:.2f}%, blend {pa['blend'] * 100:.2f}%.", ""]
    qs = {q: apply_ratio(g, "blend", table, q) for q in (0.1, 0.5, 0.9)}
    L.append("Ranges: " + ", ".join(f"{below(g.actual, qs[q]) * 100:.1f}% under the p{int(q * 100)}" for q in qs) + ".")
    return L


def main():
    ours, slp, snaps, players, out_md, out_json = sys.argv[1:7]
    m = load(ours, slp)
    # graded set: played, not ruled Out on Friday's report, projected 4+ by either
    g = m[m.played & (m.inj < 3) & ((m.model >= 4) | (m.sl >= 4))].copy()
    g["blend"] = np.nan
    weights = {}
    for q in (0.1, 0.5, 0.9):
        g[f"now{q}"] = np.nan
        g[f"new{q}"] = np.nan
    ratios = json.load(open(sys.argv[7])) if len(sys.argv) > 7 else None  # engine data/weekly-ratios.json (today's ranges)
    for s in SEASONS:
        tr, te = g[g.season != s], g.season == s
        w = fit_weights(tr)
        weights[s] = w
        g.loc[te, "blend"] = blend(g[te], w)
        trb = tr.assign(blend=blend(tr, w))
        table = fit_ratio_table(trb, "blend")
        for q in (0.1, 0.5, 0.9):
            g.loc[te, f"new{q}"] = apply_ratio(g[te], "blend", table, q)
            if ratios:
                qs = ratios["quantiles"]
                g.loc[te, f"now{q}"] = [v * np.interp(q * 100, np.arange(101), qs[p]) for p, v in zip(g[te].position, g[te].app)]
    final_w = fit_weights(g)
    if os.environ.get("BLEND_WEIGHTS"):  # keep a chosen set (e.g. when a fresh season doesn't back the refit)
        final_w = json.loads(os.environ["BLEND_WEIGHTS"])
    final_table = fit_ratio_table(g.assign(blend=blend(g, final_w)), "blend")

    L = ["# Weekly projections: ours vs Sleeper vs a blend", "",
         f"{len(g):,} player-weeks, 2021-2025 (QB/RB/WR/TE who played, projected 4+ half-PPR points by either source). "
         "Every number is out of sample: our model for a season was trained on earlier seasons only, and blend weights / ranges "
         "were fitted on the other four seasons.", "",
         "## 1. Average projection", "",
         "| Projection | Typical miss (RMSE) | Mean miss | Bias | Correlation | Seasons better than the app today |", "|---|---|---|---|---|---|"]
    names = (("app", "Sleeper as the app uses it today (WR x0.955)"), ("sl", "Sleeper raw"), ("model", "Ours"),
             ("to_date", "Season-to-date average (shrunk)"), ("blend", "**Blend (Sleeper + ours)**"))
    for c, n in names:
        e = g[c] - g.actual
        better = sum(np.sqrt(((g[g.season == s][c] - g[g.season == s].actual) ** 2).mean()) <
                     np.sqrt(((g[g.season == s]["app"] - g[g.season == s].actual) ** 2).mean()) for s in SEASONS)
        L.append(f"| {n} | {np.sqrt((e ** 2).mean()):.3f} | {e.abs().mean():.3f} | {e.mean():+.2f} | {np.corrcoef(g[c], g.actual)[0, 1]:.4f} | "
                 f"{'-' if c == 'app' else f'{better}/5'} |")
    L += ["", "Per season (RMSE):", "", "| Season | App today | Sleeper raw | Ours | Blend |", "|---|---|---|---|---|"]
    for s in SEASONS:
        x = g[g.season == s]
        L.append(f"| {s} | " + " | ".join(f"{np.sqrt(((x[c] - x.actual) ** 2).mean()):.3f}" for c in ("app", "sl", "model", "blend")) + " |")
    L += ["", "By position (RMSE):", "", "| Position | App today | Ours | Blend | Weight on ours |", "|---|---|---|---|---|"]
    for p in POS:
        x = g[g.position == p]
        L.append(f"| {p} | " + " | ".join(f"{np.sqrt(((x[c] - x.actual) ** 2).mean()):.3f}" for c in ("app", "model", "blend")) +
                 f" | {final_w.get(p, 0):.2f} |")
    L += ["", "Blend weight on ours, fitted leaving each season out: " +
          "; ".join(f"{s}: " + ", ".join(f"{p} {w[p]:.2f}" for p in POS) for s, w in weights.items()), ""]

    pa = pair_accuracy(g, ["app", "sl", "model", "blend"])
    L += ["## 2. Start/sit calls", "",
          "Every pair of same-position players in the same week, both projected 6+: how often the one projected higher scored more.", "",
          "| Projection | Right call |", "|---|---|"]
    L += [f"| {n} | {pa[c] * 100:.2f}% |" for c, n in names if c in pa]

    L += ["", "## 3. Floor / median / ceiling", "",
          "A good 10th/50th/90th percentile has 10% / 50% / 90% of real games below it (a game exactly on the line counts half). "
          "Pinball loss: lower is better.", "",
          "| Ranges | Below floor (p10) | Below median | Below ceiling (p90) | Loss p10 / p50 / p90 |", "|---|---|---|---|---|"]
    for col, n in (("now", "Today: app projection x one spread per position"), ("new", "New: blend x spread by position and projection size")):
        if g[f"{col}0.5"].isna().all():
            continue
        L.append(f"| {n} | " + " | ".join(f"{below(g.actual, g[f'{col}{q}']) * 100:.1f}%" for q in (0.1, 0.5, 0.9)) + " | " +
                 " / ".join(f"{pinball(g.actual, g[f'{col}{q}'], q):.3f}" for q in (0.1, 0.5, 0.9)) + " |")

    # all player-weeks incl. players who sat (actual 0): what a manager really faces
    a = m[(m.inj < 3) & ((m.model >= 4) | (m.sl >= 4))].copy()
    a["blend"] = blend(a, final_w)
    L += ["", "## 4. Including players who ended up not playing (scored 0)", "",
          "| Projection | RMSE | Mean miss |", "|---|---|---|"]
    for c, n in names:
        if c in ("to_date",):
            continue
        e = a[c] - a.actual0
        L.append(f"| {n} | {np.sqrt((e ** 2).mean()):.3f} | {e.abs().mean():.3f} |")

    lk = leak_check(m, snaps, players)
    L += ["", "## 5. Were Sleeper's stored projections edited after the games?", "",
          "If they were, players who got hurt early in a game would show a lower stored projection than the week before, "
          "and players who boomed would show a higher one. Ratio = this week's projection / last week's.", "",
          "| Group | Player-weeks | Sleeper ratio | Ours ratio |", "|---|---|---|---|"]
    labels = {"exit=False": "Normal game", "exit=True": "Left early (snaps under half his usual)", "boom=False": "Not a boom game",
              "boom=True": "Boom game (2x last week's projection)"}
    for k, v in lk.items():
        L.append(f"| {labels[k]} | {v['n']:,} | {v['sleeper']:.3f} | {v['ours']:.3f} |")

    if len(sys.argv) > 8:  # a later season nobody fitted on (e.g. this season so far, from build.py --all-weeks)
        L += holdout(sys.argv[8], slp, final_w, final_table)
    open(out_md, "w").write("\n".join(L) + "\n")
    # engine data (packages/engine/data/weekly-blend.json): bands with too few games are left out; the engine uses the nearest band
    engine = {
        "version": 1,
        "about": ("Weekly projection blend and ranges (research/weekly/compare.py, docs/backtests/weekly-projections.md). "
                  "weights = share of OUR weekly projection in the blend with Sleeper's, by position. ratios = 101 quantiles "
                  "(0%..100%) of actual / blended projection by position and projection band (half-PPR, 2021-2025 games)."),
        "weights": {p: round(v, 2) for p, v in final_w.items()},
        "ratios": {p: [{"from": r["from"], "to": r["to"], "n": r["n"], "q": r["q"]} for r in rows if r["n"] >= 100]
                   for p, rows in final_table.items()},
    }
    json.dump(engine, open(out_json, "w"), separators=(",", ":"))
    print("\n".join(L))


if __name__ == "__main__":
    main()
