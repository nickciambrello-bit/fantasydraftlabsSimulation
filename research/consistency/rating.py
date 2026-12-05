"""Player consistency rating (week-to-week scoring stability), shared by the season and weekly tests.

A player's rating comes only from games he already played (last season for the draft, last 17 games for a week).

Two versions are tested:
  raw   = coefficient of variation (sd / average of his weekly points). What most sites show. Low scorers always
          look "inconsistent" on this, so it is mostly a disguised measure of how good he is.
  rating = how steady he is COMPARED WITH players who score as much as he does at his position: the gap between his
          log(sd / average) and what that average usually comes with (a line fitted per position), flipped so higher =
          steadier, shown as a 0-100 percentile within his position. This is the "pure" consistency rating.
"""
import numpy as np

MIN_GAMES = 6


def cv_of(games):
    g = np.asarray(games, float)
    if len(g) < MIN_GAMES:
        return np.nan, np.nan
    m = g.mean()
    if m <= 1:
        return m, np.nan
    return m, g.std(ddof=1) / m


def fit_expected(means, cvs, poss):
    """Per position: log(cv) = a + b * log(mean). Returns {pos: (a, b)}."""
    out = {}
    means, cvs, poss = np.asarray(means, float), np.asarray(cvs, float), np.asarray(poss)
    for p in set(poss.tolist()):
        s = (poss == p) & np.isfinite(cvs) & (means > 1)
        if s.sum() < 20:
            continue
        b, a = np.polyfit(np.log(means[s]), np.log(cvs[s]), 1)
        out[p] = (float(a), float(b))
    return out


def residual(means, cvs, poss, fit):
    """Steadiness: expected log cv minus actual log cv (positive = steadier than players who score as much)."""
    r = np.full(len(means), np.nan)
    for k, (m, c, p) in enumerate(zip(means, cvs, poss)):
        if p in fit and np.isfinite(c) and m > 1:
            a, b = fit[p]
            r[k] = (a + b * np.log(m)) - np.log(c)
    return r


def percentile_by_pos(vals, poss):
    """0-100 within position (50 = typical / unknown)."""
    vals, poss = np.asarray(vals, float), np.asarray(poss)
    out = np.full(len(vals), 50.0)
    for p in set(poss.tolist()):
        s = (poss == p) & np.isfinite(vals)
        if s.sum() < 2:
            continue
        v = vals[s]
        out[s] = 100 * (np.argsort(np.argsort(v)) + 0.5) / len(v)
    return out
