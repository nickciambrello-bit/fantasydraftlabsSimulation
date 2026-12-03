"""Floor and ceiling: calibrated from how far real seasons landed from our projections.

For each position and projection tier we store percentiles of actual / projected.
A player projected for 200 points with a tier p10 of 0.45 and p90 of 1.35 gets a
floor of 90 and a ceiling of 270. Because the percentiles come from our own past
misses (made only from earlier seasons), "80% of players land between floor and
ceiling" is true by construction, and the backtest checks it.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

QS = (0.1, 0.25, 0.5, 0.75, 0.9)
TIERS = 4


def fit_ranges(p: pd.DataFrame, proj="proj_half", actual="actual_half") -> dict:
    out = {}
    for pos, g in p[p[proj] > 20].groupby("position"):
        g = g.sort_values(proj)
        edges = np.quantile(g[proj], np.linspace(0, 1, TIERS + 1))
        tiers = []
        for t in range(TIERS):
            x = g[(g[proj] >= edges[t]) & (g[proj] <= edges[t + 1])]
            r = (x[actual] / x[proj]).clip(0, 4)
            tiers.append({"upto": float(edges[t + 1]) if t < TIERS - 1 else None,
                          **{f"p{int(q * 100)}": round(float(r.quantile(q)), 3) for q in QS}, "n": int(len(x))})
        out[pos] = tiers
    return out


def apply_ranges(proj: pd.Series, pos: pd.Series, ranges: dict) -> pd.DataFrame:
    cols = {f"p{int(q * 100)}": np.zeros(len(proj)) for q in QS}
    for i, (v, ps) in enumerate(zip(proj.values, pos.values)):
        tiers = ranges.get(ps)
        if not tiers:
            continue
        t = next((t for t in tiers if t["upto"] is None or v <= t["upto"]), tiers[-1])
        for k in cols:
            cols[k][i] = v * t[k]
    return pd.DataFrame(cols, index=proj.index)


def weekly_ranges(g: pd.DataFrame, proj="model", actual="actual") -> dict:
    """Percentiles of actual minus projected, by position and projection band (points, not ratios: weeks can be 0)."""
    out = {}
    for pos, x in g.groupby("position"):
        bands = []
        for lo, hi in ((0, 8), (8, 12), (12, 16), (16, 20), (20, 99)):
            y = x[(x[proj] >= lo) & (x[proj] < hi)]
            if len(y) < 50:
                continue
            d = y[actual] - y[proj]
            bands.append({"from": lo, "to": hi, "n": int(len(y)), **{f"p{q}": round(float(d.quantile(q / 100)), 2) for q in (10, 25, 50, 75, 90)}})
        out[pos] = bands
    return out
