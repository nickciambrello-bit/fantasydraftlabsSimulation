"""Does a consistency rating help weekly projections?

  python -I research/consistency/weekly.py WEEKLY_PREDS_ALL.csv SLEEPER.csv OUT_DIR

WEEKLY_PREDS_ALL.csv  packages/projections/scripts/backtest_weekly.py output (ours, every week 2021-2025)
SLEEPER.csv           research/weekly/fetch_sleeper.py output (local only, never committed)

Same graded set and same blend as research/weekly/compare.py (the app's weekly projection). A player's rating for a week
comes only from his last 17 games played BEFORE that week (needs 6+). Everything fitted on the other seasons.

Tests:
 1. Average projection: blend vs blend + a consistency nudge (per position, fitted on other seasons).
 2. Floor / ceiling: today's ranges (by position x projection size) vs ranges that ALSO depend on the player's rating
    (separate tables for the steadiest / middle / streakiest third). If steady players really stay in a tighter range,
    the new ranges should have lower loss and the right share of games under the floor for each third.
 3. Is the rating a trait week to week? Rating from his last 17 games vs how far his NEXT games land from the projection.
"""
import os, sys

import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "../weekly"))
sys.path.insert(0, os.path.join(HERE, "../../packages/projections"))
from compare import POS, apply_ratio, below, blend, fit_ratio_table, fit_weights, load, pinball  # noqa: E402
from fdl_proj.dataset import load_history  # noqa: E402
from fdl_proj.weekly import weekly_points  # noqa: E402
from rating import fit_expected, residual  # noqa: E402

SEASONS = list(range(2021, 2026))
LOOKBACK, MIN_G = 17, 6


def past_ratings(first=2019, last=2025):
    """For every (player, season, week) he could be projected in: mean and cv of his last 17 games before that week."""
    weekly, _, _ = load_history(first, last)
    wp = weekly_points(weekly)
    wp = wp[wp.season_type == "REG"] if "season_type" in wp else wp
    wp = wp[["gsis_id", "season", "week", "position", "half"]].sort_values(["gsis_id", "season", "week"])
    g = wp.groupby("gsis_id")["half"]
    # stats of the previous LOOKBACK games (shift(1) = strictly before this game)
    wp["n_prev"] = g.transform(lambda x: x.shift(1).rolling(LOOKBACK, min_periods=1).count())
    wp["m_prev"] = g.transform(lambda x: x.shift(1).rolling(LOOKBACK, min_periods=MIN_G).mean())
    wp["s_prev"] = g.transform(lambda x: x.shift(1).rolling(LOOKBACK, min_periods=MIN_G).std())
    return wp


def attach(m, wp):
    """Ratings for each projected week. A week he didn't play has no nflverse row, so use the latest game before it."""
    key = wp[["gsis_id", "season", "week", "half"]].copy()
    # after-game stats (including this game) so a later week can look back to the most recent game
    key = key.sort_values(["gsis_id", "season", "week"])
    gg = key.groupby("gsis_id")["half"]
    key["m_after"] = gg.transform(lambda x: x.rolling(LOOKBACK, min_periods=MIN_G).mean())
    key["s_after"] = gg.transform(lambda x: x.rolling(LOOKBACK, min_periods=MIN_G).std())
    key["t"] = key.season * 100 + key.week
    m = m.copy()
    m["t"] = m.season * 100 + m.week - 1  # last game strictly before this week
    m = m.sort_values("t")
    key = key.sort_values("t")
    out = pd.merge_asof(m, key[["gsis_id", "t", "m_after", "s_after"]], on="t", by="gsis_id", direction="backward")
    out["cm"], out["cs"] = out.m_after, out.s_after
    out["cv"] = out.cs / out.cm.where(out.cm > 1)
    return out


def tercile_by_pos(v, pos):
    out = np.full(len(v), 1)
    s = pd.Series(v)
    for p in POS:
        sel = (pos == p) & np.isfinite(v)
        if sel.sum() > 30:
            r = s[sel].rank(pct=True).values
            out[sel] = np.digitize(r, [1 / 3, 2 / 3])
    return out  # 2 = steadiest third, 0 = streakiest, 1 = middle / unknown


def main():
    ours, slp, out = sys.argv[1:4]
    os.makedirs(out, exist_ok=True)
    m = load(ours, slp)
    g = m[m.played & (m.inj < 3) & ((m.model >= 4) | (m.sl >= 4))].copy()
    wp = past_ratings()
    g = attach(g, wp)
    fit = fit_expected(g.cm.values, g.cv.values, g.position.values)  # descriptive line, uses no outcomes
    g["steady"] = residual(g.cm.values, g.cv.values, g.position.values, fit)  # + = steadier than similar scorers
    g["rawsteady"] = -g.cv
    g["known"] = np.isfinite(g.steady)
    g["z"] = 0.0
    for p in POS:
        s = (g.position == p) & g.known
        g.loc[s, "z"] = ((g.loc[s, "steady"] - g.loc[s, "steady"].mean()) / g.loc[s, "steady"].std()).clip(-2, 2)
    g["tier"] = tercile_by_pos(g.steady.values, g.position.values)
    g["rtier"] = tercile_by_pos(g.rawsteady.values, g.position.values)
    g["blend"] = np.nan
    g["nudge"] = np.nan
    for q in (0.1, 0.5, 0.9):
        for c in ("now", "tier", "rtier"):
            g[f"{c}{q}"] = np.nan
    slopes = {}
    for S in SEASONS:
        tr, te = g[g.season != S].copy(), g.season == S
        w = fit_weights(tr)
        tr["blend"] = blend(tr, w)
        g.loc[te, "blend"] = blend(g[te], w)
        # 1. nudge: actual/blend - 1 regressed on z, per position
        b = {}
        for p in POS:
            x = tr[(tr.position == p) & tr.known & (tr.blend >= 4)]
            b[p] = float(np.polyfit(x.z, x.actual / x.blend - 1, 1)[0])
        slopes[S] = b
        k = g.loc[te, "position"].map(b).fillna(0).values
        g.loc[te, "nudge"] = g.loc[te, "blend"].values * (1 + k * g.loc[te, "z"].values)
        # 2. ranges
        table = fit_ratio_table(tr, "blend")
        for q in (0.1, 0.5, 0.9):
            g.loc[te, f"now{q}"] = apply_ratio(g[te], "blend", table, q)
        for col in ("tier", "rtier"):
            for t in (0, 1, 2):
                tt = fit_ratio_table(tr[tr[col] == t], "blend")
                sel = te & (g[col] == t)
                for q in (0.1, 0.5, 0.9):
                    g.loc[sel, f"{col}{q}"] = apply_ratio(g[sel], "blend", tt, q)
    g.to_csv(os.path.join(out, "weekly-rows.csv.gz"), index=False, compression="gzip")

    def rmse(x, c):
        return float(np.sqrt(((x[c] - x.actual) ** 2).mean()))

    L = ["# Consistency rating: weekly test", "",
         f"{len(g):,} player-weeks 2021-2025 (same set as the weekly projections backtest). {g.known.mean():.0%} had 6+ earlier games "
         "for a rating. Everything fitted on the other seasons.", "",
         "## 1. Average weekly projection", "",
         "| Projection | Typical miss (RMSE) | Seasons better than blend |", "|---|---|---|"]
    for c, n in (("blend", "Today's blend (Sleeper + ours)"), ("nudge", "Blend + consistency nudge")):
        better = sum(rmse(g[g.season == s], c) < rmse(g[g.season == s], "blend") for s in SEASONS)
        L.append(f"| {n} | {rmse(g, c):.4f} | {'-' if c == 'blend' else f'{better}/5'} |")
    L += ["", "Nudge size (change in projection per 1 sd steadier), fitted on other seasons: " +
          "; ".join(f"{s}: " + ", ".join(f"{p} {v * 100:+.1f}%" for p, v in b.items()) for s, b in slopes.items()), ""]
    kn = g[g.known]
    L += ["Did steady players beat their projection? (actual minus blend, points per game)", "",
          "| Third | 2021 | 2022 | 2023 | 2024 | 2025 |", "|---|---|---|---|---|---|"]
    for t, nm in ((2, "steadiest"), (1, "middle"), (0, "streakiest")):
        L.append(f"| {nm} | " + " | ".join(f"{(kn[(kn.season == s) & (kn.tier == t)].actual - kn[(kn.season == s) & (kn.tier == t)].blend).mean():+.2f}" for s in SEASONS) + " |")

    L += ["", "## 2. Floor and ceiling (10th / 90th percentile)", "",
          "A good floor has 10% of games under it, a good ceiling 90%. Pinball loss: lower is better (sum of p10 + p50 + p90).", "",
          "| Ranges | Loss (all) | Seasons better than today |", "|---|---|---|"]

    def loss(x, c):
        return sum(pinball(x.actual, x[f"{c}{q}"], q) for q in (0.1, 0.5, 0.9))

    for c, n in (("now", "Today: by position x projection size"), ("tier", "+ consistency rating thirds"), ("rtier", "+ raw swing thirds")):
        better = sum(loss(g[g.season == s], c) < loss(g[g.season == s], "now") for s in SEASONS)
        L.append(f"| {n} | {loss(g, c):.4f} | {'-' if c == 'now' else f'{better}/5'} |")
    L += ["", "The real question: with today's ranges, do steady players actually land inside a tighter range?", "",
          "| Group (today's ranges) | Player-weeks | Under floor (should be 10%) | Under ceiling (should be 90%) | Range width (p90-p10, pts) | Actual spread of results (sd of actual/projection) |",
          "|---|---|---|---|---|---|"]
    for col, lab in (("tier", "rating"), ("rtier", "raw swing")):
        for t, nm in ((2, "steadiest"), (1, "middle"), (0, "streakiest")):
            x = kn[kn[col] == t]
            L.append(f"| {nm} third by {lab} | {len(x):,} | {below(x.actual, x['now0.1']) * 100:.1f}% | {below(x.actual, x['now0.9']) * 100:.1f}% | "
                     f"{(x['now0.9'] - x['now0.1']).mean():.1f} | {(x.actual / x.blend.clip(lower=1)).std():.3f} |")
    L += ["", "By season, share under today's floor, steadiest vs streakiest third (rating):", "",
          "| Season | Steadiest | Streakiest |", "|---|---|---|"]
    for s in SEASONS:
        a = kn[(kn.season == s) & (kn.tier == 2)]
        b_ = kn[(kn.season == s) & (kn.tier == 0)]
        L.append(f"| {s} | {below(a.actual, a['now0.1']) * 100:.1f}% | {below(b_.actual, b_['now0.1']) * 100:.1f}% |")
    open(os.path.join(out, "weekly.md"), "w").write("\n".join(L) + "\n")
    print("\n".join(L))


if __name__ == "__main__":
    main()
