"""Weekly projections head-to-head: ESPN vs Sleeper vs ours vs the app's blend, on the same player-weeks.

  python research/benchmark/weekly_benchmark.py OURS.csv THIS_SEASON.csv SLEEPER.csv ESPN_WEEKLY.csv IDS.csv \
      SLEEPER_PLAYERS.json ENGINE_BLEND.json OUT.md

OURS.csv         packages/projections/scripts/backtest_weekly.py -> weekly-preds-all.csv (2021-2025, no peeking)
THIS_SEASON.csv  build.py --all-weeks (this season so far, model trained on earlier seasons)
SLEEPER.csv      research/weekly/fetch_sleeper.py;  ESPN_WEEKLY.csv  research/benchmark/fetch_espn.py
IDS.csv          DynastyProcess db_playerids.csv (espn_id <-> sleeper_id); SLEEPER_PLAYERS.json api.sleeper.app/v1/players/nfl
ENGINE_BLEND     packages/engine/data/weekly-blend.json (the app's live weights, used for the fresh season)

Same half-PPR rules for every source. Graded set: QB/RB/WR/TE who played, were not ruled Out on Friday's report,
were projected by all three sources, and were projected 4+ by at least one. App blend weights for 2021-2025 are
fitted leaving that season out (as in research/weekly/compare.py), so every number is out of sample.
"""
import json, os, sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "weekly"))
from compare import APP_SCALE, blend, fit_weights, sleeper_half  # noqa: E402
sys.path.insert(0, os.path.dirname(__file__))
from espn_to_replay import id_map, name_map, norm  # noqa: E402

POS = ("QB", "RB", "WR", "TE")
COLS = (("espn", "ESPN"), ("sl", "Sleeper"), ("model", "Ours (model alone)"), ("blend", "**App: Sleeper + ours blend**"))


def rmse(e):
    return float(np.sqrt(np.mean(np.square(e))))


def pairs(g, cols):
    """Same position, same week, both projected 6+ by Sleeper: how often the higher projection scored more."""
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
    return {c: a / max(b, 1) for c, (a, b) in res.items()}


def load(ours, this, slp, esp, ids, players):
    o = pd.concat([pd.read_csv(ours, dtype={"sleeper_id": str}), pd.read_csv(this, dtype={"sleeper_id": str})], ignore_index=True)
    o = o[o["sleeper_id"].notna()].drop_duplicates(["season", "week", "sleeper_id"])
    o["inj"] = o["inj"].fillna(0)
    s = pd.read_csv(slp, dtype={"sleeper_id": str})
    s["sl"] = sleeper_half(s)
    e = pd.read_csv(esp, dtype={"espn_id": str})
    pl = json.load(open(players))
    m, nm = id_map(pl, ids), name_map(pl)
    e["sleeper_id"] = [m.get(i) or nm.get((norm(n), p)) for i, n, p in zip(e.espn_id, e.name, e.pos)]
    e = e.dropna(subset=["sleeper_id"]).drop_duplicates(["season", "week", "sleeper_id"])
    x = o.merge(s[["season", "week", "sleeper_id", "sl"]], on=["season", "week", "sleeper_id"]).merge(
        e[["season", "week", "sleeper_id", "espn"]], on=["season", "week", "sleeper_id"])
    x["app"] = x["sl"] * x["position"].map(APP_SCALE).fillna(1.0)
    x["actual0"] = x["actual"].fillna(0.0)
    return x


def leak(x):
    """Were stored numbers edited after games? Boom game = scored 2x last week's projection. Ratio = this week / last week."""
    x = x.sort_values(["sleeper_id", "season", "week"]).copy()
    out = {}
    for c in ("espn", "sl", "model"):
        x["prev_" + c] = x.groupby(["sleeper_id", "season"])[c].shift(1)
    y = x[x.played & (x.prev_espn >= 5) & (x.prev_sl >= 5) & (x.prev_model >= 5) & (x.week == x.groupby(["sleeper_id", "season"]).week.shift(1) + 1)]
    for c in ("espn", "sl", "model"):
        boom = y.actual >= 2 * y["prev_" + c]
        out[c] = (float((y[boom][c] / y[boom]["prev_" + c]).mean()), float((y[~boom][c] / y[~boom]["prev_" + c]).mean()), int(boom.sum()))
    return out


def main():
    ours, this, slp, esp, ids, players, engine, out = sys.argv[1:9]
    x = load(ours, this, slp, esp, ids, players)
    hist = sorted(s for s in x.season.unique() if s <= 2025)
    fresh = sorted(s for s in x.season.unique() if s > 2025)
    base = x[(x.inj < 3) & ((x.model >= 4) | (x.sl >= 4) | (x.espn >= 4))].copy()
    g = base[base.played & base.actual.notna()].copy()
    g["blend"] = np.nan
    for s in hist:  # leave-one-season-out weights, exactly as the app's were fitted
        tr = g[(g.season != s) & g.season.isin(hist)]
        g.loc[g.season == s, "blend"] = blend(g[g.season == s], fit_weights(tr))
    live = json.load(open(engine))["weights"]
    for s in fresh:  # the fresh season uses the live app weights (fitted on 2021-2025 only)
        g.loc[g.season == s, "blend"] = blend(g[g.season == s], live)
    # improvement try: add ESPN as a third source (weights fitted leaving each season out)
    g["three"] = np.nan
    grid = [(a, b) for a in np.linspace(0, 0.6, 13) for b in np.linspace(0, 0.6, 13) if a + b <= 0.9]
    w3 = {}
    for s in hist + ["fresh"]:
        tr = g[g.season.isin([h for h in hist if h != s])]
        te = g.season == s if s != "fresh" else g.season.isin(fresh)
        w = {}
        for p, t in tr.groupby("position"):
            w[p] = min(grid, key=lambda ab: rmse(ab[0] * t.model + ab[1] * t.espn + (1 - ab[0] - ab[1]) * t.app - t.actual))
        w3[s] = w
        k1, k2 = g.loc[te, "position"].map(lambda p: w[p][0]), g.loc[te, "position"].map(lambda p: w[p][1])
        v = k1 * g.loc[te, "model"] + k2 * g.loc[te, "espn"] + (1 - k1 - k2) * g.loc[te, "app"]
        g.loc[te, "three"] = np.where(g.loc[te, "app"] < 0.5, g.loc[te, "app"], v)
    if os.environ.get("WRITE_ENGINE"):  # save the three-source weights fitted on all of 2021-2025 into the engine file
        tr = g[g.season.isin(hist)]
        wall = {p: min(grid, key=lambda ab: rmse(ab[0] * t.model + ab[1] * t.espn + (1 - ab[0] - ab[1]) * t.app - t.actual))
                for p, t in tr.groupby("position")}
        eng = json.load(open(engine))
        eng["espn_weights"] = {p: [round(float(a), 2), round(float(b), 2)] for p, (a, b) in wall.items()}
        eng["about_espn"] = ("espn_weights = [share of OURS, share of ESPN] when ESPN's weekly projection is available; the rest is "
                             "Sleeper's. Fitted on 2021-2025 by research/benchmark/weekly_benchmark.py (docs/backtests/beat-the-sites.md).")
        json.dump(eng, open(engine, "w"), separators=(",", ":"))
        print("engine espn_weights", eng["espn_weights"], file=sys.stderr)
    cols = COLS + (("three", "Try: Sleeper + ESPN + ours"),)

    def table(d, title, seasons_label):
        L = [f"### {title}", "", f"{len(d):,} player-weeks, {seasons_label}.", "",
             "| Projection | Typical miss (RMSE) | Mean miss | Correlation | Start/sit pairs right |", "|---|---|---|---|---|"]
        pa = pairs(d, [c for c, _ in cols])
        for c, n in cols:
            L.append(f"| {n} | {rmse(d[c] - d.actual):.3f} | {np.mean(np.abs(d[c] - d.actual)):.3f} | "
                     f"{np.corrcoef(d[c], d.actual)[0, 1]:.4f} | {pa[c] * 100:.2f}% |")
        return L + [""]

    L = ["# Weekly projections benchmark: ESPN vs Sleeper vs ours (half-PPR)", "",
         "Same player-weeks for every source (all three projected him). Out of sample: our model for each season was trained on "
         "earlier seasons only; the app's blend weights were fitted on the other seasons.", ""]
    L += table(g[g.season.isin(hist)], "2021-2025", "2021-2025")
    if fresh:
        f = g[g.season.isin(fresh)]
        L += table(f, f"{fresh[0]} so far (fresh test: nothing fitted on it)", f"{fresh[0]} weeks {int(f.week.min())}-{int(f.week.max())}")
    L += ["### Per season (RMSE, lower is better)", "", "| Season | " + " | ".join(n for _, n in cols) + " | App beats ESPN | App beats Sleeper |",
          "|---|" + "---|" * (len(cols) + 2)]
    tally = {"espn": 0, "sl": 0}
    for s in hist + fresh:
        d = g[g.season == s]
        r = {c: rmse(d[c] - d.actual) for c, _ in cols}
        b1, b2 = r["blend"] < r["espn"], r["blend"] < r["sl"]
        tally["espn"] += b1
        tally["sl"] += b2
        L.append(f"| {s} | " + " | ".join(f"{r[c]:.3f}" for c, _ in cols) + f" | {'yes' if b1 else 'no'} | {'yes' if b2 else 'no'} |")
    n = len(hist) + len(fresh)
    L += ["", f"App blend beat ESPN in {tally['espn']}/{n} seasons and Sleeper in {tally['sl']}/{n}.", ""]
    L += ["### By position, 2021-2025 (RMSE)", "", "| Position | " + " | ".join(n for _, n in cols) + " |", "|---|" + "---|" * len(cols)]
    h = g[g.season.isin(hist)]
    for p in POS:
        d = h[h.position == p]
        L.append(f"| {p} | " + " | ".join(f"{rmse(d[c] - d.actual):.3f}" for c, _ in cols) + " |")
    # what a manager really faces: include players who ended up sitting (0 points)
    a = base.copy()
    a["blend"] = np.nan
    for s in hist:
        tr = g[(g.season != s) & g.season.isin(hist)]
        a.loc[a.season == s, "blend"] = blend(a[a.season == s], fit_weights(tr))
    for s in fresh:
        a.loc[a.season == s, "blend"] = blend(a[a.season == s], live)
    L += ["", "### Including players who ended up not playing (scored 0), all seasons", "", "| Projection | RMSE | Mean miss |", "|---|---|---|"]
    for c, n in COLS:
        L.append(f"| {n} | {rmse(a[c] - a.actual0):.3f} | {np.mean(np.abs(a[c] - a.actual0)):.3f} |")
    lk = leak(x)
    L += ["", "### Were stored numbers edited after the games?", "",
          "Boom game = scored 2x last week's projection. If a site rewrote its numbers after the fact, its projection for a boom "
          "week would jump above last week's. Ratio = this week's projection / last week's.", "",
          "| Source | Boom weeks | Ratio in boom weeks | Ratio otherwise |", "|---|---|---|---|"]
    for c, n in (("espn", "ESPN"), ("sl", "Sleeper"), ("model", "Ours")):
        L.append(f"| {n} | {lk[c][2]:,} | {lk[c][0]:.3f} | {lk[c][1]:.3f} |")
    L += ["", "Three-source weights (ours, ESPN; rest Sleeper) fitted leaving each season out: " +
          "; ".join(f"{s}: " + ", ".join(f"{p} {w[p][0]:.2f}/{w[p][1]:.2f}" for p in POS) for s, w in w3.items())]
    open(out, "w").write("\n".join(L) + "\n")
    print("\n".join(L))


if __name__ == "__main__":
    main()
