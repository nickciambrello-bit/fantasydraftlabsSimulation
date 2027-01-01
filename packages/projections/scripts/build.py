"""Builds the projections the app uses: season-long (preseason) and, during the
season, the coming week. Writes one JSON file of OUR derived numbers only
(no raw third-party data), safe to commit to the public repo.

  python scripts/build.py OUT.json [--season 2026] [--as-of 2026-08-25]

Run by the GitHub Actions workflow "Projections" (.github/workflows/projections.yml).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fdl_proj.last_season import last_season_stats, shipped_block  # noqa: E402
from fdl_proj.dataset import load_history, season_rows  # noqa: E402
from fdl_proj.model import SeasonModel, score, std_points  # noqa: E402
from fdl_proj.ranges import apply_ranges, fit_ranges, weekly_ranges  # noqa: E402
from fdl_proj.sources import describe_sources, nflverse  # noqa: E402
from fdl_proj.teamctx import add_topdown, fit_coefs, team_context, team_fp_shares  # noqa: E402
from fdl_proj.weekly import FEATS_V2, RankingModel, WeeklyModel, build_week_rows, ranking_lists, defense_allowed, vegas, weekly_points  # noqa: E402

TRAIN_FROM = 2015
STAT = ["passing_yards", "passing_tds", "passing_interceptions", "rushing_yards", "rushing_tds", "receiving_yards",
        "receiving_tds", "fumbles_lost", "receptions"]
VERSION = "season-v1 / weekly-v2"


def r2(x):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), 2)


def season_preds(rows, s):
    m = SeasonModel().fit(rows[rows["season"] < s])
    te = rows[rows["season"] == s]
    pr = m.predict(te)
    pr["proj_half"] = score(pr, 0.5).values
    pr["proj_std"] = std_points(pr).values
    if "y_games" in te:
        pr["actual_half"] = score(pd.DataFrame({c: te["y_" + c].values for c in STAT}), 0.5).values
    return pr


def risk_block(r, season):
    """Age, share of games played in each of his last 3 seasons in the league (most recent first; None = not in the league
    yet), new team and new head coach (both vs last season; only meaningful once this season's rosters are set)."""
    first = pd.to_numeric(r.get("rookie_year"), errors="coerce")
    if pd.isna(first):
        first = pd.to_numeric(r.get("entry_year"), errors="coerce")
    num = lambda x: 0.0 if x is None or pd.isna(x) else float(x)  # noqa: E731
    games = []
    for k in (1, 2, 3):
        s = season - k
        if pd.isna(first) or first > s:
            games.append(None)
        else:
            games.append(round(float(min(1.0, num(r.get(f"g{k}")) / (16 if s <= 2020 else 17))), 3))
    rookie = r.get("rookie") == 1
    return {"age": r2(r.get("age")), "games": games,
            "new_team": bool(not rookie and num(r.get("g1")) > 0 and r.get("same1") == 0),
            "new_coach": bool(r.get("coach_change") == 1)}


def pre_table(p):
    g = p["games"].clip(lower=1)
    return pd.DataFrame({"gsis_id": p["gsis_id"], "sleeper_id": p["sleeper_id"], "full_name": p["full_name"], "position": p["position"],
                         "team": p["team"], "season": p["season"], "depth_rank": p["depth_rank"],
                         "pre_pts": p["proj_std"] / g, "pre_rec": p["receptions"] / g, "pre_ptd": p["passing_tds"] / g,
                         "pre_att": p["attempts_pg"], "pre_car": p["carries_pg"], "pre_tgt": p["targets_pg"]})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--season", type=int)
    ap.add_argument("--as-of")
    ap.add_argument("--all-weeks", help="also write every week of this season so far (each from earlier weeks only) to this CSV")
    a = ap.parse_args()
    today = dt.date.fromisoformat(a.as_of) if a.as_of else dt.date.today()
    season = a.season or (today.year if today.month >= 3 else today.year - 1)
    as_of = today.isoformat()

    # History: every completed season, plus this season's weeks so far (if any).
    try:
        nflverse.weekly_stats(season)
        has_current = True
    except Exception:
        has_current = False
    weekly, ps, ts = load_history(TRAIN_FROM - 3, season if has_current else season - 1)
    players = nflverse.players()
    past = pd.concat([season_rows(s, ps, ts, players) for s in range(TRAIN_FROM, season)], ignore_index=True)
    try:
        roster = nflverse.weekly_rosters(season)
    except Exception:
        roster = nflverse.season_roster(season)
    cur = season_rows(season, ps, ts, players, as_of=min(as_of, f"{season}-09-01"), with_targets=False, roster_df=roster)
    rows = pd.concat([past, cur], ignore_index=True)
    for c in ("sleeper_id",):
        rows[c] = pd.to_numeric(rows[c], errors="coerce").astype("Int64").astype(str).replace("<NA>", None)

    # Rolling preseason projections for the last 4 seasons: training data for the weekly model + ranges.
    hist = pd.concat([season_preds(rows, s) for s in range(season - 4, season)], ignore_index=True)
    ranges = fit_ranges(hist)
    now = season_preds(rows, season)
    rng = apply_ranges(now["proj_half"], now["position"], ranges)

    # Draft-day flags the market misprices (docs/backtests/what-beats-adp.md): veterans coming off a season
    # of under 10 games are priced ~18% too high by ADP; rookies taken after round 7 ~5%.
    fl = cur.set_index("gsis_id")[["g1", "rookie"]]
    # Risk tags in the app (engine projections/boomBust.ts, docs/backtests/boom-bust.md).
    risk = cur.drop_duplicates("gsis_id").set_index("gsis_id")
    # Last season's usage/efficiency (this season so far once it has started): draft-board flags in the app.
    stats_season = season if has_current else season - 1
    try:
        last = last_season_stats(stats_season)
    except Exception:
        last = None
    out_players = {}
    for i, p in now.iterrows():
        if p["proj_half"] < 5:
            continue
        key = p["sleeper_id"] or f"gsis:{p['gsis_id']}"
        out_players[key] = {
            "name": p["full_name"], "pos": p["position"], "team": p["team"], "gsis_id": p["gsis_id"],
            "season": {"games": r2(p["games"]), "line": [r2(p["proj_std"]), r2(p["receptions"]), r2(p["passing_tds"])],
                       "half": r2(p["proj_half"]), "p10": r2(rng.at[i, "p10"]), "p50": r2(rng.at[i, "p50"]), "p90": r2(rng.at[i, "p90"]),
                       "opp_per_game": {"pass_att": r2(p["attempts_pg"]), "carries": r2(p["carries_pg"]), "targets": r2(p["targets_pg"])}},
            "flags": {"rookie": bool(fl.at[p["gsis_id"], "rookie"] == 1) if p["gsis_id"] in fl.index else False,
                      "missed_last_season": bool(fl.at[p["gsis_id"], "rookie"] != 1 and fl.at[p["gsis_id"], "g1"] < 10) if p["gsis_id"] in fl.index else False},
        }
        if p["gsis_id"] in risk.index:
            out_players[key]["risk"] = risk_block(risk.loc[p["gsis_id"]], season)
        if last is not None and p["gsis_id"] in last.index:
            out_players[key]["last"] = shipped_block(last.loc[p["gsis_id"]], stats_season)

    week_info = None
    if has_current:
        week_info = weekly_block(season, weekly, hist, now, out_players, a.all_weeks)

    doc = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "as_of": as_of, "season": season, "model": VERSION,
        "about": ("Fantasy Draft Labs' own projections, made from public NFL stats. Season line = [standard points, receptions, passing TDs] "
                  "(4-pt passing TDs, no PPR); re-score for any league. p10/p50/p90 are half-PPR season points: 80% of players land "
                  "between p10 and p90 in our backtests."),
        "credits": [s["attribution"] for s in describe_sources() if s["key"] == "nflverse"],
        "season_ranges": ranges,
        "week": week_info,
        "players": out_players,
    }
    with open(a.out, "w") as f:
        json.dump(doc, f, separators=(",", ":"))
    print(f"{len(out_players)} players, season {season}, week {week_info['week'] if week_info else '-'}", file=sys.stderr)


def weekly_block(season, weekly, hist, now, out_players, all_weeks_csv=None):
    """Projection for the next week of the current season."""
    wp = weekly_points(weekly)
    vg = vegas(nflverse.schedules())
    dfa = defense_allowed(wp)
    nxt = next_week(season, wp)
    pre_all = pd.concat([pre_table(hist), pre_table(now)], ignore_index=True)
    train, train_all = [], []
    for s in sorted(hist["season"].unique()):
        inj = _inj(s)
        n = 18 if s >= 2021 else 17
        train.append(build_week_rows(int(s), pre_all, wp, vg, dfa, inj, range(1, n + 1), _snaps(s)))
        # rankings also learn from players with no preseason number (they change teammates' vacated volume too, so the
        # app's weekly numbers keep their own rows and stay exactly as before)
        train_all.append(build_week_rows(int(s), pre_all, wp, vg, dfa, inj, range(1, n + 1), _snaps(s), with_walk_ons=True))
    train = pd.concat(train, ignore_index=True)
    train_all = pd.concat(train_all, ignore_index=True)
    # ranges from a held-out season, then refit on everything
    last = train["season"].max()
    m = WeeklyModel(FEATS_V2).fit(train[train["season"] < last])
    ho = train[(train["season"] == last) & train["played"]].copy()
    hp = m.predict(ho)
    ho["model"] = (hp["p_std"] + 0.5 * hp["p_rec"]).values
    wr = weekly_ranges(ho.assign(actual=ho["half"]))
    m = WeeklyModel(FEATS_V2).fit(train)
    if all_weeks_csv:
        past = build_week_rows(season, pre_all, wp, vg, dfa, _inj(season), range(1, nxt + 1), _snaps(season))
        pp = m.predict(past)
        pp["model"] = pp["p_std"] + 0.5 * pp["p_rec"]
        pp["actual"] = past["half"].values
        pp["played"] = past["played"].values
        pp.to_csv(all_weeks_csv, index=False)
    rows = build_week_rows(season, pre_all, wp, vg, dfa, _inj(season), range(nxt, nxt + 1), _snaps(season))
    rows_all = build_week_rows(season, pre_all, wp, vg, dfa, _inj(season), range(nxt, nxt + 1), _snaps(season), with_walk_ons=True)
    if rows.empty:
        return None
    # Our own weekly rankings (expected half-PPR points, ours only): public rankings page + FantasyPros accuracy entry.
    # Team-first features (teamctx.py) from play-by-play: team pace/volume, what the defense allows, his share.
    seasons = sorted(int(s) for s in hist["season"].unique())
    off, dfn = team_context(range(seasons[0] - 1, season + 1))
    coef = fit_coefs(off, dfn, train_all, wp, seasons)
    shares = team_fp_shares(wp)
    train_td = add_topdown(train_all, off, dfn, shares, coef)
    rows_td = add_topdown(rows_all.reset_index(drop=True), off, dfn, shares, coef)
    rankings = ranking_lists(RankingModel().fit(train_td).predict(rows_td))
    pr = m.predict(rows)
    pr["implied"] = rows["implied"].values
    pr["def_rel"] = rows["def_rel"].values
    for _, p in pr.iterrows():
        key = p["sleeper_id"] if isinstance(p["sleeper_id"], str) and p["sleeper_id"] else f"gsis:{p['gsis_id']}"
        if key not in out_players:
            continue
        half = p["p_std"] + 0.5 * p["p_rec"]
        bands = wr.get(p["position"], [])
        # the band that covers this projection, else the nearest one (top bands can be thin)
        band = next((b for b in bands if b["from"] <= half < b["to"]), None) or \
            (min(bands, key=lambda b: min(abs(half - b["from"]), abs(half - b["to"]))) if bands else None)
        out_players[key]["week"] = {
            "opp": p["opp"], "line": [r2(p["p_std"]), r2(p["p_rec"]), r2(p["p_ptd"])], "half": r2(half),
            "p10": r2(max(0.0, half + band["p10"])) if band else None, "p90": r2(half + band["p90"]) if band else None,
            "injury": {0: None, 1: "Questionable", 2: "Doubtful", 3: "Out"}.get(int(p["inj"])),
            # context for explanations (already priced into the projection; adding them again made it worse)
            "team_total": r2(p["implied"]), "opp_vs_pos": r2(p["def_rel"]),
        }
    return {"week": nxt, "ranges": wr, "rankings": {
        "scoring": "half-PPR", "made_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "about": ("Our own weekly rankings: expected half-PPR points = points if he plays x chance he plays, from public NFL stats "
                  "only (nflverse), no other site's projections or rankings."),
        **rankings}}


def next_week(season, wp):
    """The week being played now or next: the first week with a game not yet final (so after Thursday night's
    game we still project the rest of that week). Falls back to the week after the last one with stats."""
    try:
        sc = nflverse.schedules()
        sc = sc[sc["season"] == season]
        open_weeks = sc[sc["home_score"].isna()]["week"]
        if len(open_weeks):
            return int(open_weeks.min())
    except Exception:
        pass
    played = wp[wp["season"] == season]["week"].max()
    return int(played) + 1 if pd.notna(played) else 1


def _snaps(s):
    try:
        return nflverse.snap_counts(int(s))
    except Exception:
        return None


def _inj(s):
    try:
        d = nflverse.injuries(int(s))
        d["season"] = int(s)
        return d
    except Exception:
        return None


if __name__ == "__main__":
    main()
