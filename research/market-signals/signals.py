"""Which free, last-season signals predict a player beating or missing his ADP price?

  python -I research/market-signals/signals.py SEASON_PREDS.csv OUT_DIR

SEASON_PREDS.csv comes from packages/projections/scripts/backtest_season.py (needs --first 2019 so the
prior-season ADP exists for 2020). Uses only the nflverse weekly stats cache (FDL_CACHE) and Sleeper ADP.

Method ("ADP first, then adjust"):
  price    = half-PPR season points that players at this positional ADP rank scored in OTHER seasons
  residual = actual points - price
  1. Each signal on its own: top third vs bottom third of the signal, within position and draft range,
     residual gap per season. A signal counts only if the gap points the same way in 5+ of 6 seasons.
  2. All signals together: a small ridge model per position predicts the residual, fitted on the other
     seasons only (leave-one-season-out). Graded as price + predicted residual vs price alone.
Writes OUT_DIR/signals.md, OUT_DIR/adjusted.csv (for the draft replay).
"""
import os, sys, json, gzip, warnings
import numpy as np, pandas as pd
warnings.filterwarnings("ignore")
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "../../packages/projections/scripts"))
sys.path.insert(0, os.path.join(HERE, "../../packages/projections"))
from backtest_season import market_curve  # noqa: E402

CACHE = os.environ.get("FDL_CACHE", os.path.expanduser("~/.cache/fdl-proj"))
METRIC = os.environ.get("METRIC", "season")
TEAM_FIX = {"STL": "LA", "SD": "LAC", "OAK": "LV"}


def spearman(a, b):
    return float(pd.Series(np.asarray(a)).rank().corr(pd.Series(np.asarray(b)).rank()))


def prior_stats(season):
    """Per-player stats from season-1 regular season (last week dropped: resting starters)."""
    w = pd.read_csv(os.path.join(CACHE, f"stats_week_{season - 1}.csv"), low_memory=False)
    w = w[w.season_type == "REG"].copy()
    w = w[w.week < w.week.max()]
    w["team"] = w["team"].replace(TEAM_FIX)
    num = ["attempts", "sacks_suffered", "passing_tds", "passing_yards", "passing_interceptions", "passing_air_yards",
           "carries", "rushing_yards", "rushing_tds", "rushing_10", "receptions", "targets", "receiving_yards",
           "receiving_tds", "receiving_first_downs", "receiving_air_yards", "receiving_yards_after_catch",
           "rushing_fumbles_lost", "receiving_fumbles_lost", "sack_fumbles_lost"]
    for c in num:
        w[c] = pd.to_numeric(w.get(c, 0), errors="coerce").fillna(0)
    tm = w[w.position == "QB"].groupby(["team", "week"]).attempts.sum().rename("tm_att")
    tt = w.groupby(["team", "week"]).targets.sum().rename("tm_tgt")
    w = w.join(tm, on=["team", "week"]).join(tt, on=["team", "week"])
    w["pts"] = (w.passing_yards * .04 + w.passing_tds * 4 - w.passing_interceptions * 2 + w.rushing_yards * .1 +
                w.rushing_tds * 6 + w.receptions * .5 + w.receiving_yards * .1 + w.receiving_tds * 6 -
                2 * (w.rushing_fumbles_lost + w.receiving_fumbles_lost + w.sack_fumbles_lost))
    w["rush_pts"] = w.rushing_yards * .1 + w.rushing_tds * 6
    w["rec_pts"] = w.receptions * .5 + w.receiving_yards * .1 + w.receiving_tds * 6
    g = w.groupby("player_id")
    s = g[num + ["pts", "rush_pts", "rec_pts", "tm_att", "tm_tgt"]].sum()
    s["g"] = g.week.nunique()
    out = pd.DataFrame(index=s.index)
    out["g_prev"] = s.g
    out["ppg_prev"] = s.pts / s.g
    out["rush_ppg"] = s.rush_pts / s.g
    out["rec_ppg"] = s.rec_pts / s.g
    out["pass_td_rate"] = (s.passing_tds / s.attempts).where(s.attempts >= 150)
    out["pts_per_dropback"] = (s.pts / (s.attempts + s.sacks_suffered)).where(s.attempts >= 150)
    out["pass_att_pg"] = (s.attempts / s.g).where(s.attempts >= 150)
    out["pass_adot"] = (s.passing_air_yards / s.attempts).where(s.attempts >= 150)
    out["yds_per_team_att"] = (s.receiving_yards / s.tm_att).where(s.tm_att >= 150)   # free stand-in for yards/route
    out["tgt_per_team_att"] = (s.targets / s.tm_att).where(s.tm_att >= 150)
    out["fd_per_team_att"] = (s.receiving_first_downs / s.tm_att).where(s.tm_att >= 150)
    out["tgt_share"] = (s.targets / s.tm_tgt).where(s.tm_tgt >= 150)
    out["adot"] = (s.receiving_air_yards / s.targets).where(s.targets >= 30)
    out["yac_per_rec"] = (s.receiving_yards_after_catch / s.receptions).where(s.receptions >= 20)
    out["td_pg"] = (s.receiving_tds + s.rushing_tds) / s.g
    out["run10_rate"] = (s.rushing_10 / s.carries).where(s.carries >= 50)
    out.loc[out.g_prev < 4, [c for c in out.columns if c != "g_prev"]] = np.nan
    return out


SIGNALS = {  # position -> signals tested (all from last season unless noted)
    "QB": ["rush_ppg", "pass_td_rate", "pts_per_dropback", "pass_att_pg", "pass_adot", "ppg_prev", "career_year",
           "prev_adp_rank", "team_env", "pass_game_share", "catchers_score"],
    "RB": ["rec_ppg", "yds_per_team_att", "tgt_per_team_att", "run10_rate", "td_pg", "ppg_prev", "career_year",
           "prev_adp_rank", "team_env", "pass_game_share", "teammate_rb"],
    "WR": ["ppg_prev", "yds_per_team_att", "fd_per_team_att", "tgt_share", "adot", "yac_per_rec", "td_pg",
           "career_year", "prev_adp_rank", "team_env", "pass_game_share", "catchers_score", "teammate_wr_rank"],
    "TE": ["ppg_prev", "yds_per_team_att", "tgt_per_team_att", "fd_per_team_att", "adot", "td_pg", "career_year",
           "prev_adp_rank", "team_env", "pass_game_share", "catchers_score"],
}
BANDS = {"QB": [12, 24, 36], "RB": [18, 42, 60], "WR": [18, 42, 60], "TE": [6, 18, 30]}


def band(pos, prk):
    a, b, _ = BANDS[pos]
    return "early" if prk <= a else ("middle" if prk <= b else "late")


def rules_model(p, seasons, shrink=0.5, need=4):
    """Nested: for each held-out season, keep only signals that held in `need` of the other 5 seasons."""
    adj = p.market.copy()
    for S in seasons:
        tr = p[p.season != S]
        for pos, sigs in SIGNALS.items():
            for sig in sigs:
                for bd in ("early", "middle", "late"):
                    d = tr[(tr.position == pos) & (tr.band == bd) & tr[sig].notna()]
                    if len(d) < 30:
                        continue
                    lo_c, hi_c = d[sig].quantile([1 / 3, 2 / 3])
                    per = []
                    for s in d.season.unique():
                        x = d[d.season == s]
                        hi, lo = x.resid[x[sig] > hi_c], x.resid[x[sig] < lo_c]
                        if len(hi) >= 2 and len(lo) >= 2:
                            per.append(hi.mean() - lo.mean())
                    gap = d.resid[d[sig] > hi_c].mean() - d.resid[d[sig] < lo_c].mean()
                    if len(per) < 4 or sum(np.sign(v) == np.sign(gap) for v in per) < need:
                        continue
                    te = (p.season == S) & (p.position == pos) & (p.band == bd) & p[sig].notna()
                    adj[te & (p[sig] > hi_c)] += shrink * gap / 2
                    adj[te & (p[sig] < lo_c)] -= shrink * gap / 2
    return adj


def main():
    preds_path, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    p = pd.read_csv(preds_path, dtype={"sleeper_id": str})
    p = p[p.adp.notna() & (p.adp < 999)].copy()
    if METRIC == "ppg":  # points per game, players with 8+ games (how most analysts grade "beat ADP")
        p = p[p.actual_games >= 8].copy()
        p["actual_half"] = p.actual_half / p.actual_games
    p["market"] = market_curve(p)
    p["prk"] = p.groupby(["season", "position"]).adp.rank(method="first")
    pl = pd.read_csv(os.path.join(CACHE, "players.csv"), low_memory=False)
    rs = pl.set_index("gsis_id").rookie_season
    p["career_year"] = p.season - pd.to_numeric(p.gsis_id.map(rs), errors="coerce") + 1
    prev = p.set_index(["season", "gsis_id"]).prk
    p["prev_adp_rank"] = [prev.get((s - 1, g), 80.0) for s, g in zip(p.season, p.gsis_id)]
    p["prev_adp_rank"] = np.minimum(p.prev_adp_rank, 80.0)
    # current team from the preseason roster, then team "environment" from the market prices of teammates
    rost = []
    for s in sorted(p.season.unique()):
        r = pd.read_csv(os.path.join(CACHE, f"roster_week_{s}.csv"), low_memory=False)
        r = r.sort_values("week").drop_duplicates("gsis_id")[["gsis_id", "team"]]
        r["season"] = s
        rost.append(r)
    rost = pd.concat(rost)
    rost["team"] = rost.team.replace(TEAM_FIX)
    p = p.drop(columns=[c for c in ["team"] if c in p]).merge(rost, on=["season", "gsis_id"], how="left")
    top = p[p.adp <= 180]
    for name, mask in (("env_all", None), ("env_pass", ["QB", "WR", "TE"]), ("env_catch", ["WR", "TE"]),
                       ("env_rb", ["RB"]), ("env_wr", ["WR"])):
        t = top if mask is None else top[top.position.isin(mask)]
        tot = t.groupby(["season", "team"]).market.sum()
        p[name] = [tot.get((s, tm), 0.0) for s, tm in zip(p.season, p.team)]
    me = np.where(p.adp <= 180, p.market.fillna(0), 0.0)
    p["team_env"] = p.env_all
    p["pass_game_share"] = p.env_pass / p.env_all.replace(0, np.nan)
    p["catchers_score"] = p.env_catch - np.where(p.position.isin(["WR", "TE"]), me, 0)
    p["teammate_rb"] = p.env_rb - np.where(p.position == "RB", me, 0)
    wr_rank = p[p.position == "WR"].groupby(["season", "team"]).adp.rank(method="first")
    p["teammate_wr_rank"] = wr_rank.reindex(p.index)
    st = pd.concat([prior_stats(s).assign(season=s) for s in sorted(p.season.unique())]).reset_index()
    st = st.rename(columns={"player_id": "gsis_id"})
    p = p.merge(st, on=["season", "gsis_id"], how="left")
    p = p[(p.season >= 2020) & p.market.notna() & (p.adp <= 180)].copy()
    p["resid"] = p.actual_half - p.market
    p["band"] = [band(a, b) for a, b in zip(p.position, p.prk)]
    seasons = sorted(p.season.unique())

    L = ["# Which last-season signals beat the ADP price? (2020-2025, Sleeper half-PPR ADP 1-180)", "",
         f"{len(p)} player-seasons. Residual = real half-PPR season points minus the ADP price (what players at that "
         "positional ADP rank scored in other seasons). Gap = average residual of the top third of the signal minus "
         "the bottom third, inside the same position and draft range. 'Holds' = same direction in 5+ of 6 seasons.", ""]
    single = []
    for pos, sigs in SIGNALS.items():
        L += [f"## {pos}", "", "| Signal | Range | n | Gap (pts) | " + " | ".join(map(str, seasons)) + " | Holds |",
              "|---|---|---|---|" + "---|" * len(seasons) + "---|"]
        for sig in sigs:
            for bd in ("early", "middle", "late", "all"):
                d = p[(p.position == pos) & ((p.band == bd) if bd != "all" else True)]
                d = d[d[sig].notna()]
                if len(d) < 36:
                    continue
                try:
                    q = pd.qcut(d[sig].rank(method="first"), 3, labels=False)
                except ValueError:
                    continue
                per = []
                for s in seasons:
                    x = d[d.season == s]; qq = q[d.season == s]
                    hi, lo = x.resid[qq == 2], x.resid[qq == 0]
                    per.append(hi.mean() - lo.mean() if len(hi) >= 2 and len(lo) >= 2 else np.nan)
                gap = d.resid[q == 2].mean() - d.resid[q == 0].mean()
                sg = np.sign(gap)
                agree = int(np.nansum([np.sign(v) == sg for v in per]))
                holds = agree >= 5
                single.append(dict(pos=pos, sig=sig, band=bd, n=len(d), gap=gap, agree=agree, holds=holds))
                L.append(f"| {sig} | {bd} | {len(d)} | {gap:+.1f} | " + " | ".join("" if np.isnan(v) else f"{v:+.0f}" for v in per)
                         + f" | {'yes' if holds else ''} {agree}/6 |")
        L.append("")
    pd.DataFrame(single).to_csv(os.path.join(out, "single-signals.csv"), index=False)

    # ---- combined: leave-one-season-out ridge on the residual, per position ----
    from sklearn.linear_model import Ridge
    p["adj"] = np.nan
    feats_used = {}
    for pos, sigs in SIGNALS.items():
        d = p[p.position == pos]
        X = d[sigs].copy()
        for c in sigs:  # band interactions: early vs rest
            X[c + "_miss"] = X[c].isna().astype(float)
        X["early"] = (d.band == "early").astype(float)
        X["late"] = (d.band == "late").astype(float)
        for c in sigs:
            X[c + "_x_early"] = X[c] * X["early"]
        for s in seasons:
            tr, te = d.season != s, d.season == s
            Xt = X[tr]; med = Xt.median(); sd = Xt.std().replace(0, 1)
            Z = lambda M: ((M.fillna(med) - med) / sd).fillna(0).values
            m = Ridge(alpha=float(os.environ.get("RIDGE_ALPHA", 300))).fit(Z(Xt), d.resid[tr].values)
            p.loc[d.index[te.values], "adj"] = d.market[te].values + m.predict(Z(X[te]))
        m = Ridge(alpha=float(os.environ.get("RIDGE_ALPHA", 300))).fit(((X.fillna(X.median()) - X.median()) / X.std().replace(0, 1)).fillna(0).values, d.resid.values)
        feats_used[pos] = sorted(zip(X.columns, m.coef_), key=lambda t: -abs(t[1]))[:8]

    p["rules"] = rules_model(p, seasons)
    L += ["## All signals together (each season fitted on the other five)", "",
          "'+ signals' = ridge on every signal. '+ rules' = only signals whose top-vs-bottom-third gap pointed the same way in "
          "4+ of the 5 training seasons, each worth half its average gap. Both are refit for every held-out season.", "",
          "| Position | Price: miss | + signals: miss | Rank corr price | Rank corr + signals | Seasons better | + rules: miss | Rank corr + rules | Seasons better |",
          "|---|---|---|---|---|---|---|---|---|"]
    for pos in ["QB", "RB", "WR", "TE", "ALL"]:
        d = p if pos == "ALL" else p[p.position == pos]
        mae0 = (d.market - d.actual_half).abs().mean(); mae1 = (d.adj - d.actual_half).abs().mean()
        grp = ["season", "position"]
        r0 = [spearman(g.market, g.actual_half) for _, g in d.groupby(grp)]
        r1 = [spearman(g.adj, g.actual_half) for _, g in d.groupby(grp)]
        better = sum(np.mean([b for (k, _), b in zip(d.groupby(grp), r1) if k[0] == s]) >
                     np.mean([a for (k, _), a in zip(d.groupby(grp), r0) if k[0] == s]) for s in seasons)
        r2 = [spearman(g.rules, g.actual_half) for _, g in d.groupby(grp)]
        better2 = sum(np.mean([b for (k, _), b in zip(d.groupby(grp), r2) if k[0] == s]) >
                      np.mean([a for (k, _), a in zip(d.groupby(grp), r0) if k[0] == s]) for s in seasons)
        mae2 = (d.rules - d.actual_half).abs().mean()
        L.append(f"| {pos} | {mae0:.1f} | {mae1:.1f} | {np.mean(r0):.3f} | {np.mean(r1):.3f} | {better}/6 | {mae2:.1f} | {np.mean(r2):.3f} | {better2}/6 |")
    L += ["", "Biggest weights (fitted on all seasons, standardized, points per 1 SD):", ""]
    for pos, fl in feats_used.items():
        L.append(f"- {pos}: " + ", ".join(f"{c} {w:+.1f}" for c, w in fl))
    open(os.path.join(out, "signals.md"), "w").write("\n".join(L) + "\n")
    p[["season", "sleeper_id", "gsis_id", "position", "adp", "prk", "band", "market", "adj", "rules", "actual_half", "resid"]].to_csv(
        os.path.join(out, "adjusted.csv"), index=False)
    print("\n".join(L))


if __name__ == "__main__":
    main()
