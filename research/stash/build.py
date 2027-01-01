"""Stash score research (see docs/backtests/stash-score.md).

For every NFL team-week 2018-2026 it records, using only what was known before
that week's games:
  - RB1 and RB2 on the team's depth chart,
  - RB1's state: healthy / listed (Questionable on last week's report) /
    missed (didn't play last week, or Doubtful/Out),
  - RB1's Sleeper projection that week (half PPR),
and, from what happened next, for each of the next 6 weeks (0 = this week):
  - whether RB1 sat out that game ("the job opened"; injury, benching or
    release all count), and whether RB2 then led the team's RBs in carries,
  - RB2's real half-PPR points that week.

Then it fits the Stash odds walk-forward: the fit used to test season S only
sees seasons before S. Fits are copied to research/stash/results/fits.json.

  python3 -I research/stash/build.py NFL_DIR SLEEPER_DIR OUT_DIR

NFL_DIR: nflverse depth_charts_Y.parquet, injuries_Y.parquet, stats_Y.parquet
(stats_player_week), games.csv, ids.csv (dynastyprocess db_playerids).
SLEEPER_DIR: players.json, proj/p_Y_W.json (RB projections 2018-20); 2021+
projections are read from research/start-sit/data/Y.json.gz.
"""
import gzip, json, pathlib, sys
import pandas as pd

NFL, SLP, OUT = (pathlib.Path(a) for a in sys.argv[1:4])
REPO = pathlib.Path(__file__).resolve().parents[2]
SEASONS = range(2018, 2027)
HORIZON = 6
STATES = ["healthy", "listed", "missed"]

games = pd.read_csv(NFL / "games.csv")
games = games[games.game_type == "REG"]


def last_week(season):
    return int(games[games.season == season].week.max())


# ---------------------------------------------------------------- ids
ids = pd.read_csv(NFL / "ids.csv", dtype=str)
g2s = {g: s for g, s in zip(ids.gsis_id, ids.sleeper_id) if isinstance(g, str) and isinstance(s, str)}
for sid, p in json.load(open(SLP / "players.json")).items():
    if p.get("gsis_id"):
        g2s.setdefault(p["gsis_id"].strip(), sid)


# ---------------------------------------------------------------- projections (half PPR, Sleeper ids)
def projections(season):
    out = {}
    if season <= 2020:
        for w in range(1, 18):
            f = SLP / "proj" / f"p_{season}_{w}.json"
            rows = json.load(open(f)) if f.exists() else []
            out[w] = {r["player_id"]: r["stats"].get("pts_half_ppr") or 0 for r in rows}
    else:
        f = REPO / "research/start-sit/data" / f"{season}.json.gz"
        if f.exists():
            d = json.load(gzip.open(f, "rt"))
            for w, m in d["projections"].items():
                out[int(w)] = {pid: (v["s"].get("pts_half_ppr") or 0) for pid, v in m.items() if v.get("pos") == "RB"}
    return out


# ---------------------------------------------------------------- depth charts -> RB1/RB2 per team-week
def depth(season):
    d = pd.read_parquet(NFL / f"depth_charts_{season}.parquet")
    out = {}
    if "depth_team" in d.columns:  # weekly file (through 2024)
        d = d[(d.game_type == "REG") & (d.formation == "Offense") & (d.depth_position.isin(["RB", "HB"]))]
        d = d.assign(rank=pd.to_numeric(d.depth_team, errors="coerce"))
        for (team, week), g in d.groupby(["club_code", "week"]):
            g = g.sort_values("rank")
            ids_ = [x for x in g.gsis_id if isinstance(x, str)]
            if len(ids_) >= 2:
                out[(team, int(week))] = ids_[:2]
    else:  # daily snapshots (2025+): latest snapshot before the Wednesday of that week
        d = d[d.pos_abb == "RB"]
        d = d.assign(day=d.dt.str[:10])
        sch = games[games.season == season]
        for week in range(1, last_week(season) + 1):
            first = pd.to_datetime(sch[sch.week == week].gameday).min()
            cutoff = (first - pd.Timedelta(days=first.weekday() - 2 if first.weekday() >= 2 else first.weekday() + 5)).strftime("%Y-%m-%d")
            snap = d[d.day <= cutoff]
            if snap.empty:
                continue
            snap = snap[snap.day == snap.day.max()]
            for team, g in snap.groupby("team"):
                g = g.sort_values("pos_rank")
                ids_ = [x for x in g.gsis_id if isinstance(x, str)]
                if len(ids_) >= 2:
                    out[(team, week)] = ids_[:2]
    return out


TEAM_FIX = {"LA": "LA", "LAR": "LA", "JAC": "JAX", "OAK": "LV", "SD": "LAC", "STL": "LA", "WSH": "WAS"}


def build_season(season):
    stats = pd.read_parquet(NFL / f"stats_{season}.parquet")
    stats = stats[stats.season_type == "REG"]
    stats["half"] = (stats.fantasy_points + stats.fantasy_points_ppr) / 2
    rb = stats[stats.position == "RB"]
    leader = {}  # (team, week) -> gsis with most RB carries
    for (team, week), g in rb.groupby(["team", "week"]):
        g = g.sort_values("carries", ascending=False)
        if g.carries.iloc[0] > 0:
            leader[(team, int(week))] = g.player_id.iloc[0]
    played = {(r.player_id, int(r.week)): (r.carries or 0) + (r.targets or 0) for r in stats.itertuples()}
    pts = {(r.player_id, int(r.week)): r.half for r in stats.itertuples()}
    team_played = {(t, int(w)) for t, w in zip(stats.team, stats.week)}
    inj = pd.read_parquet(NFL / f"injuries_{season}.parquet")
    inj = inj[inj.game_type == "REG"] if "game_type" in inj.columns else inj
    status = {(r.gsis_id, int(r.week)): r.report_status for r in inj.itertuples() if isinstance(r.report_status, str)}
    proj = projections(season)
    dc = depth(season)
    last = last_week(season)
    rows = []
    for (team0, week), (rb1, rb2) in dc.items():
        team = TEAM_FIX.get(team0, team0)
        if (team, week) not in team_played:
            continue  # bye
        # Last game the team played before this week.
        prev = max((w for (t, w) in team_played if t == team and w < week), default=None)
        if prev is None:
            state = "healthy"
        else:
            s = status.get((rb1, prev))
            did_play = played.get((rb1, prev), 0) > 0
            state = "missed" if (not did_play or s in ("Out", "Doubtful")) else ("listed" if s == "Questionable" else "healthy")
        s1, s2 = g2s.get(rb1), g2s.get(rb2)
        p1 = proj.get(week, {}).get(s1) if s1 else None
        # His latest projection as a real starter (>= 3), this week or before: known at the time.
        base = next((proj.get(k, {}).get(s1) for k in range(week, 0, -1) if s1 and (proj.get(k, {}).get(s1) or 0) >= 3), None)
        opens, leads, pts2 = [], [], []
        for j in range(HORIZON):
            t = week + j
            if t > last or (team, t) not in team_played:
                opens.append(None); leads.append(None); pts2.append(None); continue
            opens.append(int(played.get((rb1, t), 0) == 0))
            leads.append(int(leader.get((team, t)) == rb2))
            pts2.append(float(pts.get((rb2, t), 0.0)))
        rows.append(dict(season=season, week=week, team=team, rb1=s1, rb2=s2, state=state, proj1=p1, base1=base, opens=opens, leads=leads, pts2=pts2))
    return rows


MIN_BASE = 6


def fit(rows):
    """Open odds per state and weeks ahead, plus points when open vs RB1's projection.

    Only real starters count (latest starter projection >= 6 half-PPR points).
    This week (j = 0) is 0 on purpose: this week's projections already know
    whether the starter plays (a backup whose starter is out already projects
    high), so upside only counts for the weeks after.
    """
    rows = [r for r in rows if (r.get("base1") or 0) >= MIN_BASE]
    p = {}
    for st in STATES:
        p[st] = [0.0]
        for j in range(1, HORIZON):
            xs = [r["opens"][j] for r in rows if r["state"] == st and r["opens"][j] is not None]
            # Light shrink toward the healthy rate so thin cells don't swing.
            base = p["healthy"][j] if st != "healthy" else None
            n, k = len(xs), sum(xs)
            p[st].append(round((k + 20 * base) / (n + 20), 4) if base is not None else round(k / max(1, n), 4))
    num = den = 0.0
    for r in rows:
        for j in range(1, HORIZON):
            if r["opens"][j] == 1:
                num += r["pts2"][j]; den += r["base1"]
    return {"open": p, "pointsRatio": round(num / den, 4) if den else 0.7, "teamWeeks": len(rows)}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    allrows = {}
    for s in SEASONS:
        allrows[s] = build_season(s)
        print(s, len(allrows[s]), "team-weeks", {st: sum(r["state"] == st for r in allrows[s]) for st in STATES}, flush=True)
    json.dump({str(s): r for s, r in allrows.items()}, gzip.open(OUT / "team_weeks.json.gz", "wt"))
    fits = {}
    for test in range(2021, 2028):
        train = [r for s, rs in allrows.items() if s < test for r in rs]
        fits[str(test)] = fit(train)
    json.dump(fits, open(OUT / "fits.json", "w"), indent=1)
    res = REPO / "research/stash/results"
    res.mkdir(exist_ok=True)
    json.dump(fits, open(res / "fits.json", "w"), indent=1)
    print(json.dumps(fits["2021"]), "\n", json.dumps(fits["2027"]))


if __name__ == "__main__":
    main()
