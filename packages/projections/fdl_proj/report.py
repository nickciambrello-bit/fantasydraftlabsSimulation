"""Weekly Matchup Report, shared layer: calculated once per update for every league.

For report week W of a season, everything here uses only games played BEFORE week W (plus last season), so the
same code rebuilds past weeks without future results leaking in.

Outputs (one list of plain dicts per table, see supabase/weekly-report.sql):
- defense_ranks: defense vs position, adjusted for the offenses faced, full season and last 5, rank 1-32 (1 = best
  matchup for the fantasy player), for std / half / ppr, plus the adjusted stat components so any custom scoring
  can be re-scored exactly (points are linear in the components).
- player_usage: snap share, target share, rush share, red-zone work, expected vs actual points for last game /
  last 3 / season, role trend, usage with a teammate out, results in good vs bad matchups.
- game_environment: total, spread, implied points, implied vs recent scoring, kickoff (ET).
- report_notes: plain template sentences for each section, with the exact facts and ids behind them.

Matchup numbers EXPLAIN a projection; they are never added to it (our projections already include the opponent and
the Vegas total). Sample sizes travel with every number; fewer than 4 games is labelled a small sample.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from .report_data import COMP_KEYS, PART, PRESETS, points

VERSION = "weekly-report-v1"
SPLITS = {  # split -> (position, parts of the game it counts)
    "QB": ("QB", {"pass", "rush", "rec", "fum"}),
    "QB_pass": ("QB", {"pass"}),
    "QB_rush": ("QB", {"rush"}),
    "RB": ("RB", {"pass", "rush", "rec", "fum"}),
    "RB_rush": ("RB", {"rush"}),
    "RB_rec": ("RB", {"rec"}),
    "WR": ("WR", {"pass", "rush", "rec", "fum"}),
    "TE": ("TE", {"pass", "rush", "rec", "fum"}),
}
MAIN_SPLIT = {"QB": "QB", "RB": "RB", "WR": "WR", "TE": "TE"}
K_OFFENSE = 4.0  # games of league average mixed into an offense's own average (its "normal" output)
K_PRIOR = 3.0  # games of last season's number mixed into a defense's number (early-season blend)
PRIOR_KEEP = 0.5  # how much of last season's defensive edge we expect to carry over (year-to-year regression)
SMALL_SAMPLE = 4  # fewer games than this = "small sample", no strong claims
SCORINGS = ("std", "half", "ppr")
ET = ZoneInfo("America/New_York")


def r1(x, n=1):
    return None if x is None or (isinstance(x, float) and (math.isnan(x) or math.isinf(x))) else round(float(x), n)


# --------------------------------------------------------------------------------------------- defense vs position
def offense_games(pf: pd.DataFrame) -> pd.DataFrame:
    """One row per (season, week, offense team, defense team, split): the stat components the offense's players at
    that position produced. Only real games (a team with no players at a position that week gets zeros)."""
    rows = []
    for split, (pos, parts) in SPLITS.items():
        x = pf[pf.position == pos]
        keep = [k for k in COMP_KEYS if PART[k] in parts]
        g = x.groupby(["season", "week", "team", "opp"])[keep].sum()
        for k in COMP_KEYS:
            if k not in keep:
                g[k] = 0.0
        g = g.reset_index()
        g["split"] = split
        rows.append(g)
    og = pd.concat(rows, ignore_index=True)
    # every team-game gets every split (zeros where nobody at that position touched the ball)
    games = pf[["season", "week", "team", "opp"]].drop_duplicates()
    full = games.merge(pd.DataFrame({"split": list(SPLITS)}), how="cross")
    og = full.merge(og, on=["season", "week", "team", "opp", "split"], how="left").fillna({k: 0.0 for k in COMP_KEYS})
    return og


def _defense_diffs(og: pd.DataFrame, upto_week: int | None) -> pd.DataFrame:
    """Each defense-game's allowed components minus the offense's normal output (its own average in games before the
    week, shrunk K_OFFENSE games toward the league average). upto_week=None uses the whole season."""
    g = og if upto_week is None else og[og.week < upto_week]
    if g.empty:
        return g.assign(**{f"d_{k}": [] for k in COMP_KEYS})
    lg = g.groupby("split")[list(COMP_KEYS)].mean()
    tot = g.groupby(["team", "split"])[list(COMP_KEYS)].agg(["sum", "count"])
    base = {}
    for k in COMP_KEYS:
        s, n = tot[(k, "sum")], tot[(k, "count")]
        l = lg[k].reindex(tot.index.get_level_values("split")).to_numpy()
        base[k] = (s.to_numpy() + K_OFFENSE * l) / (n.to_numpy() + K_OFFENSE)
    base = pd.DataFrame(base, index=tot.index).add_prefix("b_").reset_index()
    x = g.merge(base, on=["team", "split"], how="left")
    for k in COMP_KEYS:
        x[f"d_{k}"] = x[k] - x[f"b_{k}"]
    return x


def _final_edges(og_last: pd.DataFrame) -> pd.DataFrame:
    """Last season's full-season adjusted edge per (defense, split): the early-season prior."""
    if og_last is None or og_last.empty:
        return pd.DataFrame(columns=["opp", "split"] + [f"d_{k}" for k in COMP_KEYS])
    x = _defense_diffs(og_last, None)
    return x.groupby(["opp", "split"])[[f"d_{k}" for k in COMP_KEYS]].mean().reset_index()


def defense_ranks(og: pd.DataFrame, og_last: pd.DataFrame | None, season: int, week: int, teams: list[str]) -> list[dict]:
    """Defense vs position for report week `week`, using games before it. Rank 1 = allows the most adjusted fantasy
    points = best matchup for the fantasy player."""
    cur = og[og.season == season]
    x = _defense_diffs(cur, week)
    lg = (cur[cur.week < week] if len(cur[cur.week < week]) else (og_last if og_last is not None else cur)).groupby("split")[list(COMP_KEYS)].mean()
    prior = _final_edges(og_last).set_index(["opp", "split"]) if og_last is not None else None
    dcols = [f"d_{k}" for k in COMP_KEYS]
    out = []
    for split in SPLITS:
        xs = x[x.split == split] if len(x) else x
        rows = []
        for team in teams:
            gs = xs[xs.opp == team].sort_values("week") if len(xs) else xs
            n = len(gs)
            mean = gs[dcols].mean().to_numpy() if n else np.zeros(len(dcols))
            pr = prior.loc[(team, split)].to_numpy() * PRIOR_KEEP if prior is not None and (team, split) in prior.index else np.zeros(len(dcols))
            adj = (n * mean + K_PRIOR * pr) / (n + K_PRIOR)
            last5 = gs.tail(5)
            l5 = last5[dcols].mean().to_numpy() if len(last5) else np.full(len(dcols), np.nan)
            raw = gs[list(COMP_KEYS)].mean().to_numpy() if n else np.full(len(dcols), np.nan)
            base = lg.loc[split].to_numpy() if split in lg.index else np.zeros(len(dcols))
            rows.append(dict(team=team, n=n, n5=len(last5), adj=adj, l5=l5, raw=raw, base=base,
                             prior_weight=r1(K_PRIOR / (n + K_PRIOR), 2)))
        for sc in SCORINGS:
            w = np.array([float(PRESETS[sc].get(k, 0)) for k in COMP_KEYS])
            pos = SPLITS[split][0]
            if pos in ("TE", "RB", "WR"):
                w = w + np.array([float(PRESETS[sc].get(f"bonus_rec_{pos.lower()}", 0)) if k == "rec" else 0 for k in COMP_KEYS])
            lg_pts = float(rows[0]["base"] @ w) if rows else 0.0
            full = [float(r["adj"] @ w) for r in rows]
            l5v = [float(np.nan_to_num(r["l5"]) @ w) if r["n5"] else None for r in rows]
            rank_full = pd.Series(full).round(2).rank(ascending=False, method="min").astype(int).tolist()
            s5 = pd.Series([v if v is not None else -1e9 for v in l5v])
            rank_l5 = s5.rank(ascending=False, method="min").astype(int).tolist()
            for i, r in enumerate(rows):
                out.append({
                    "season": season, "week": week, "defense": r["team"], "position": pos, "split": split, "scoring": sc,
                    "games": r["n"], "games_last5": r["n5"], "small_sample": r["n"] < SMALL_SAMPLE,
                    "prior_weight": r["prior_weight"],
                    "league_avg_pts": r1(lg_pts, 2),
                    "allowed_pts": r1(float(np.nan_to_num(r["raw"]) @ w), 2) if r["n"] else None,
                    "adj_pts": r1(lg_pts + full[i], 2), "adj_vs_avg": r1(full[i], 2), "rank": rank_full[i],
                    "last5_vs_avg": r1(l5v[i], 2) if l5v[i] is not None else None,
                    "rank_last5": rank_l5[i] if r["n5"] else None,
                    # Per-game adjusted components (league average + edge) so any league's scoring can be applied.
                    "components": {k: r1(float(r["base"][j] + r["adj"][j]), 3) for j, k in enumerate(COMP_KEYS)},
                })
    return out


def custom_rank(rows: list[dict], scoring: dict) -> dict[tuple[str, str], tuple[float, int]]:
    """Re-score stored components with a league's own scoring -> {(defense, split): (adj points, rank)}. Uses any one
    preset's rows (components don't depend on the preset)."""
    by = {}
    for r in rows:
        if r["scoring"] != "half":
            continue
        by.setdefault(r["split"], []).append((r["defense"], points(r["components"], scoring, r["position"])))
    out = {}
    for split, vals in by.items():
        ranks = pd.Series([round(v, 2) for _, v in vals]).rank(ascending=False, method="min").astype(int).tolist()
        for (d, v), rk in zip(vals, ranks):
            out[(d, split)] = (round(v, 2), rk)
    return out


# ---------------------------------------------------------------------------------------------------- player usage
def _team_totals(pf: pd.DataFrame) -> pd.DataFrame:
    return pf.groupby(["season", "week", "team"]).agg(tm_targets=("targets", "sum"), tm_carries=("carries", "sum"),
                                                     tm_rz_tgt=("rz_tgt", "sum"), tm_rz_car=("rz_car", "sum")).reset_index()


ARR_COLS = ("week", "targets", "carries", "tm_targets", "tm_carries", "rz_tgt", "rz_car", "i10_tgt", "i10_car",
            "tm_rz_tgt", "tm_rz_car", "air_yards", "ybc", "yac", "snap_pct") + COMP_KEYS + tuple(f"x_{k}" for k in COMP_KEYS)


def _arrays(g: pd.DataFrame) -> dict[str, np.ndarray]:
    return {c: (g[c].to_numpy(dtype=float) if c in g else np.full(len(g), np.nan)) for c in ARR_COLS}


def _window(A: dict[str, np.ndarray], m, pos: str) -> dict:
    """Usage numbers over a set of player-games. `A` = column arrays, `m` = slice or boolean mask of the games."""
    g = {c: v[m] for c, v in A.items()}
    n = len(g["week"])
    if n == 0:
        return {"games": 0}
    def share(a, b):
        t = np.nansum(g[b])
        return r1(np.nansum(g[a]) / t, 3) if t else None
    snap = g["snap_pct"]
    comp = {k: r1(np.nansum(g[k]), 2) for k in COMP_KEYS}
    has_x = bool(np.isfinite(g["x_rec"]).any() or np.isfinite(g["x_pass_yd"]).any() or np.isfinite(g["x_rush_yd"]).any())
    xcomp = {k: r1(np.nansum(g[f"x_{k}"]), 2) for k in COMP_KEYS} if has_x else {}
    car = np.nansum(g["carries"])
    contact = np.nansum(g["ybc"]) + np.nansum(g["yac"])
    rz_tm = np.nansum(g["tm_rz_tgt"]) + np.nansum(g["tm_rz_car"])
    out = {
        "games": n, "weeks": [int(w) for w in g["week"]],
        "snap_pct": r1(np.nanmean(snap), 3) if np.isfinite(snap).any() else None,
        "snap_games": int(np.isfinite(snap).sum()),
        "target_share": share("targets", "tm_targets"), "rush_share": share("carries", "tm_carries"),
        "targets_pg": r1(np.nanmean(g["targets"]), 2), "carries_pg": r1(np.nanmean(g["carries"]), 2),
        "rz_targets": int(np.nansum(g["rz_tgt"])), "rz_carries": int(np.nansum(g["rz_car"])),
        "i10_targets": int(np.nansum(g["i10_tgt"])), "i10_carries": int(np.nansum(g["i10_car"])),
        "rz_share": r1((np.nansum(g["rz_tgt"]) + np.nansum(g["rz_car"])) / rz_tm, 3) if rz_tm else None,
        "air_yards_pg": r1(np.nanmean(g["air_yards"]), 1),
        "ybc_per_carry": r1(np.nansum(g["ybc"]) / car, 2) if car and contact else None,
        "yac_per_carry": r1(np.nansum(g["yac"]) / car, 2) if car and contact else None,
        "components": comp,
    }
    if has_x:
        out["expected_components"] = xcomp
    for sc in SCORINGS:
        act = points(comp, PRESETS[sc], pos) / n
        out[f"pts_pg_{sc}"] = r1(act, 2)
        if has_x:
            xp = points(xcomp, PRESETS[sc], pos) / n
            out[f"xpts_pg_{sc}"] = r1(xp, 2)
            out[f"over_expected_pg_{sc}"] = r1(act - xp, 2)
    if has_x:
        td = lambda c: 6 * (c["rush_td"] + c["rec_td"]) + 4 * c["pass_td"]  # noqa: E731
        out["td_pts_over_expected_pg"] = r1((td(comp) - td(xcomp)) / n, 2)
    return out


def _trend(A: dict[str, np.ndarray], pos: str) -> dict | None:
    """Role rising / falling: last 3 games vs the player's earlier games this season (needs 3+ earlier games)."""
    n = len(A["week"])
    if n < 7:  # 3 recent games vs at least 4 earlier ones
        return None
    last, before = slice(n - 3, n), slice(0, n - 3)
    def sh(m, a, b):
        t = np.nansum(A[b][m])
        return np.nansum(A[a][m]) / t if t else 0.0
    sl, sb = A["snap_pct"][last], A["snap_pct"][before]
    d_snap = float(np.nanmean(sl) - np.nanmean(sb)) if np.isfinite(sl).any() and np.isfinite(sb).any() else 0.0
    runs = pos == "RB"  # QB role = snaps only (a QB's share of team carries is noise)
    opp_last = (sh(last, "targets", "tm_targets") if pos != "QB" else 0) + (sh(last, "carries", "tm_carries") if runs else 0)
    opp_before = (sh(before, "targets", "tm_targets") if pos != "QB" else 0) + (sh(before, "carries", "tm_carries") if runs else 0)
    d_opp = opp_last - opp_before
    label = "steady"
    if d_snap >= 0.10 or d_opp >= 0.07:
        label = "rising"
    if d_snap <= -0.10 or d_opp <= -0.07:
        label = "falling" if label == "steady" else "mixed"
    return {"label": label, "snap_change": r1(d_snap, 3), "share_change": r1(d_opp, 3),
            "last3_games": 3, "earlier_games": n - 3}


def _with_without(A: dict[str, np.ndarray], mates: list[tuple[str, str, set]], pid: str) -> list[dict]:
    """Player's usage in his games with vs without each key teammate (same team, season to date)."""
    out = []
    weeks = A["week"]
    for mid, mpos, mweeks in mates:
        if mid == pid:
            continue
        w = np.isin(weeks, list(mweeks))
        if w.all() or not w.any():
            continue
        def sh(m):
            t, c = np.nansum(A["tm_targets"][m]), np.nansum(A["tm_carries"][m])
            sp = A["snap_pct"][m]
            return (r1(np.nansum(A["targets"][m]) / t, 3) if t else None, r1(np.nansum(A["carries"][m]) / c, 3) if c else None,
                    r1(np.nanmean(sp), 3) if np.isfinite(sp).any() else None)
        a, b = sh(w), sh(~w)
        n_out = int((~w).sum())
        out.append({"teammate_id": mid, "teammate_position": mpos, "games_with": int(w.sum()), "games_without": n_out,
                    "target_share_with": a[0], "target_share_without": b[0], "rush_share_with": a[1],
                    "rush_share_without": b[1], "snap_pct_with": a[2], "snap_pct_without": b[2],
                    "small_sample": min(n_out, int(w.sum())) < SMALL_SAMPLE})
    return out


def player_usage(pf: pd.DataFrame, season: int, week: int, ranks_by_week: dict[int, dict]) -> list[dict]:
    """Usage and trends per player for report week `week` (games before it). `ranks_by_week[w][(defense, split)]`
    is the half-PPR rank that defense had going into week w (for the good vs bad matchup splits)."""
    cur = pf[(pf.season == season) & (pf.week < week) & pf.sleeper_id.notna()]
    if cur.empty:
        return []
    cur = cur.merge(_team_totals(pf[pf.season == season]), on=["season", "week", "team"], how="left")
    # key teammates: meaningful roles (season snap share >= 50% or opportunity share >= 15%)
    agg = cur.groupby(["sleeper_id", "team", "position"]).agg(
        weeks=("week", lambda s: sorted(set(s))), snap=("snap_pct", "mean"), t=("targets", "sum"), c=("carries", "sum"),
        tt=("tm_targets", "sum"), tc=("tm_carries", "sum")).reset_index()
    agg["opp_share"] = agg.t / agg.tt.replace(0, np.nan) + agg.c / agg.tc.replace(0, np.nan)
    key = agg[((agg.snap >= 0.5) | (agg.opp_share >= 0.15)) & (agg.weeks.str.len() >= 3)]
    cur = cur.copy()
    cur["pts_half"] = points(cur, PRESETS["half"], cur.position)
    cur["rank_then"] = [ranks_by_week.get(int(w), {}).get((o, MAIN_SPLIT[ps]), 16) for w, o, ps in zip(cur.week, cur.opp, cur.position)]
    mates_by_team: dict[str, list] = {}
    for r in key.itertuples():
        mates_by_team.setdefault(r.team, []).append((r.sleeper_id, r.position, set(r.weeks)))
    out = []
    for pid, p in cur.sort_values("week").groupby("sleeper_id"):
        team = p.team.iloc[-1]
        p_team = p[p.team == team]  # usage numbers describe his current team only
        pos = p.position.iloc[-1]
        A = _arrays(p_team)
        row = {"season": season, "week": week, "player_id": pid, "gsis_id": p.gsis_id.iloc[-1], "name": p.name.iloc[-1],
               "position": pos, "team": team,
               "last_game": _window(A, slice(-1, None), pos), "last3": _window(A, slice(-3, None), pos),
               "season_to_date": _window(A, slice(None), pos), "trend": _trend(A, pos),
               "teammate_out": _with_without(A, mates_by_team.get(team, []), pid)}
        # results in good vs bad matchups (rank of the defense at the time, half PPR, main split)
        rk = p["rank_then"].to_numpy()
        pts = p["pts_half"].to_numpy()
        good, bad = pts[(rk <= 10)], pts[(rk >= 23)]
        row["matchup_splits"] = {"scoring": "half", "good_games": int(len(good)), "good_pts_pg": r1(good.mean(), 2) if len(good) else None,
                                 "bad_games": int(len(bad)), "bad_pts_pg": r1(bad.mean(), 2) if len(bad) else None,
                                 "good_is_rank": "1-10", "bad_is_rank": "23-32"}
        out.append(row)
    return out


# ------------------------------------------------------------------------------------------------ game environment
def kickoff_et(gameday: str, gametime: str) -> str | None:
    try:
        t = dt.datetime.strptime(f"{gameday} {gametime}", "%Y-%m-%d %H:%M").replace(tzinfo=ET)
        return t.isoformat()
    except Exception:
        return None


def game_environment(sched: pd.DataFrame, season: int, week: int) -> list[dict]:
    """Lines and recent scoring for every game in the week. nflverse spread_line > 0 means the home team is favored."""
    s = sched[sched.season == season]
    played = s[(s.week < week) & s.home_score.notna()]
    pts = pd.concat([played[["week", "home_team", "home_score"]].set_axis(["week", "team", "pts"], axis=1),
                     played[["week", "away_team", "away_score"]].set_axis(["week", "team", "pts"], axis=1)])
    pts = pts.sort_values("week")
    out = []
    for _, g in s[s.week == week].iterrows():
        row = {"season": season, "week": week, "game_id": g.game_id, "away": g.away_team, "home": g.home_team,
               "kickoff_et": kickoff_et(g.gameday, g.gametime), "weekday": g.weekday,
               "total": r1(g.total_line), "spread_home": r1(g.spread_line), "teams": {}}
        for side, team in (("home", g.home_team), ("away", g.away_team)):
            tp = pts[pts.team == team]
            imp = None
            if not pd.isna(g.total_line) and not pd.isna(g.spread_line):
                imp = (g.total_line + g.spread_line) / 2 if side == "home" else (g.total_line - g.spread_line) / 2
            season_pg = tp.pts.mean() if len(tp) else None
            last3 = tp.pts.tail(3).mean() if len(tp) else None
            row["teams"][team] = {"implied": r1(imp), "season_ppg": r1(season_pg), "season_games": len(tp),
                                  "last3_ppg": r1(last3), "last3_games": min(3, len(tp)),
                                  "implied_vs_last3": r1(imp - last3) if imp is not None and last3 is not None else None,
                                  "implied_vs_season": r1(imp - season_pg) if imp is not None and season_pg is not None else None}
        out.append(row)
    return out


# ------------------------------------------------------------------------------------------------ notes (templates)
POS_WORD = {"QB": "quarterbacks", "RB": "running backs", "WR": "wide receivers", "TE": "tight ends"}


def _fmt(x, n=1):
    return f"{x:.{n}f}"


def _key_players(usage_by_team: dict, team: str, pos: str | None, k: int, scoring: str) -> list[dict]:
    rows = [u for u in usage_by_team.get(team, []) if (pos is None or u["position"] == pos)]
    # only players who played in the team's most recent game (not hurt, cut or traded away since)
    latest = max((u["last_game"]["weeks"][-1] for u in usage_by_team.get(team, []) if u["last_game"].get("weeks")), default=None)
    rows = [u for u in rows if u["season_to_date"].get("games", 0) > 0 and u["last_game"].get("weeks", [None])[-1] == latest]
    key = f"xpts_pg_{scoring}"
    rows.sort(key=lambda u: -(u["season_to_date"].get(key) or u["season_to_date"].get(f"pts_pg_{scoring}") or 0))
    return rows[:k]


def _player_note(u: dict, scoring: str) -> tuple[str, dict]:
    s = u["season_to_date"]
    facts = {"player_id": u["player_id"], "games": s["games"], "snap_pct": s.get("snap_pct"),
             "target_share": s.get("target_share"), "rush_share": s.get("rush_share"),
             "pts_pg": s.get(f"pts_pg_{scoring}"), "xpts_pg": s.get(f"xpts_pg_{scoring}"),
             "trend": (u.get("trend") or {}).get("label")}
    bits = []
    if s.get("snap_pct") is not None:
        bits.append(f"{round(100 * s['snap_pct'])}% snap share")
    if u["position"] in ("WR", "TE") and s.get("target_share") is not None:
        bits.append(f"{round(100 * s['target_share'])}% target share")
    if u["position"] == "RB" and s.get("rush_share") is not None:
        bits.append(f"{round(100 * s['rush_share'])}% of carries")
    if s.get(f"xpts_pg_{scoring}") is not None:
        bits.append(f"{_fmt(s[f'pts_pg_{scoring}'])} pts/g vs {_fmt(s[f'xpts_pg_{scoring}'])} expected")
    trend = (u.get("trend") or {}).get("label")
    if trend in ("rising", "falling"):
        bits.append(f"role {trend} over the last 3")
    small = ", small sample" if s["games"] < SMALL_SAMPLE else ""
    text = f"{u['name']}: " + ", ".join(bits) + f" ({s['games']} game{'s' if s['games'] != 1 else ''}{small})."
    return text, facts


def report_notes(season: int, week: int, ranks: list[dict], usage: list[dict], env: list[dict], data_as_of: str) -> list[dict]:
    """Template sentences per section and scoring type. Every number in a note is in its facts."""
    usage_by_team: dict[str, list[dict]] = {}
    for u in usage:
        usage_by_team.setdefault(u["team"], []).append(u)
    opp_of = {}
    for g in env:
        opp_of[g["home"]] = g["away"]
        opp_of[g["away"]] = g["home"]
    out = []
    for sc in SCORINGS:
        # Games with high totals
        games = sorted([g for g in env if g["total"] is not None], key=lambda g: -g["total"])[:3]
        items = []
        for g in games:
            fav = g["home"] if (g["spread_home"] or 0) > 0 else g["away"]
            th, ta = g["teams"][g["home"]], g["teams"][g["away"]]
            text = (f"{g['away']} at {g['home']}: total {_fmt(g['total'])}, {fav} favored by {_fmt(abs(g['spread_home'] or 0))}. "
                    f"Implied points {g['away']} {_fmt(ta['implied'])}, {g['home']} {_fmt(th['implied'])}.")
            players = []
            for team in (g["away"], g["home"]):
                for u in _key_players(usage_by_team, team, None, 3, sc):
                    t, f = _player_note(u, sc)
                    players.append({"text": t, "facts": f})
            items.append({"text": text, "facts": {"game_id": g["game_id"], "total": g["total"], "spread_home": g["spread_home"],
                                                  "implied": {g["away"]: ta["implied"], g["home"]: th["implied"]},
                                                  "last3_ppg": {g["away"]: ta["last3_ppg"], g["home"]: th["last3_ppg"]}},
                          "players": players, "team_ids": [g["away"], g["home"]]})
        out.append(_note_row(season, week, "high_totals", sc, items, data_as_of))
        # Position sections: 5 best and 5 worst matchups among teams playing this week
        for pos in ("QB", "WR", "TE", "RB"):
            rk = [r for r in ranks if r["scoring"] == sc and r["split"] == pos and r["defense"] in opp_of]
            rk.sort(key=lambda r: r["rank"])
            split_rows = {(r["defense"], r["split"]): r for r in ranks if r["scoring"] == sc and r["position"] == pos}
            sections = []
            for label, chosen in (("best", rk[:5]), ("worst", rk[-5:][::-1])):
                for r in chosen:
                    off = opp_of[r["defense"]]
                    small = " Small sample." if r["small_sample"] else ""
                    text = (f"{off} vs {r['defense']}: {r['defense']} ranks #{r['rank']} for {POS_WORD[pos]}, allowing "
                            f"{r['adj_vs_avg']:+.1f} pts/g vs average after adjusting for offenses faced ({r['games']} games)")
                    if r["rank_last5"] is not None:
                        text += f"; #{r['rank_last5']} over the last {r['games_last5']}"
                    text += "." + small
                    facts = {"defense": r["defense"], "offense": off, "rank": r["rank"], "adj_vs_avg": r["adj_vs_avg"],
                             "games": r["games"], "rank_last5": r["rank_last5"], "games_last5": r["games_last5"],
                             "small_sample": r["small_sample"]}
                    if pos in ("QB", "RB"):
                        a, b = (f"{pos}_pass", f"{pos}_rush") if pos == "QB" else (f"{pos}_rush", f"{pos}_rec")
                        ra, rb = split_rows.get((r["defense"], a)), split_rows.get((r["defense"], b))
                        if ra and rb:
                            wa, wb = ("passing", "rushing") if pos == "QB" else ("rushing", "receiving")
                            text += f" {wa.capitalize()} #{ra['rank']}, {wb} #{rb['rank']}."
                            facts[f"rank_{wa}"], facts[f"rank_{wb}"] = ra["rank"], rb["rank"]
                    players = []
                    for u in _key_players(usage_by_team, off, pos, 1 if pos in ("QB", "TE") else 3 if pos == "WR" else 2, sc):
                        t, f = _player_note(u, sc)
                        players.append({"text": t, "facts": f})
                    sections.append({"group": label, "text": text, "facts": facts, "players": players,
                                     "team_ids": [off, r["defense"]]})
            out.append(_note_row(season, week, pos.lower(), sc, sections, data_as_of))
    return out


def _note_row(season, week, section, scoring, items, data_as_of):
    players, teams = [], []
    for it in items:
        teams += it.get("team_ids", [])
        for p in it.get("players", []):
            players.append(p["facts"]["player_id"])
    return {"season": season, "week": week, "section": section, "scoring": scoring, "template": True,
            "items": items, "player_ids": sorted(set(players)), "team_ids": sorted(set(teams)), "data_as_of": data_as_of,
            "model_version": VERSION}


# ---------------------------------------------------------------------------------------------------- versions
def content_hash(row: dict, skip: tuple[str, ...] = ("data_as_of", "computed_at", "version", "content_hash")) -> str:
    body = {k: v for k, v in row.items() if k not in skip}
    return hashlib.sha1(json.dumps(body, sort_keys=True, default=str).encode()).hexdigest()


def build_week(pf: pd.DataFrame, og: pd.DataFrame, og_last: pd.DataFrame | None, sched: pd.DataFrame, season: int, week: int,
               ranks_by_week: dict[int, dict], data_as_of: str) -> dict[str, list[dict]]:
    teams = sorted(set(sched[sched.season == season].home_team) | set(sched[sched.season == season].away_team))
    ranks = defense_ranks(og, og_last, season, week, teams)
    ranks_by_week[week] = {(r["defense"], r["split"]): r["rank"] for r in ranks if r["scoring"] == "half"}
    usage = player_usage(pf, season, week, ranks_by_week)
    env = game_environment(sched, season, week)
    notes = report_notes(season, week, ranks, usage, env, data_as_of)
    return {"defense_ranks": ranks, "player_usage": usage, "game_environment": env, "report_notes": notes}
