"""Grade preseason (draft) positional rankings FantasyPros-style: ours vs FantasyPros consensus vs ADP order.

  python run_draft.py SEASON_PREDS.csv DB_FPECR.parquet IDS.csv ACTUAL.parquet
SEASON_PREDS.csv from packages/projections/scripts/backtest_season.py (each season projected from earlier seasons only).
"""
import sys
import numpy as np
import pandas as pd
import fp_grade as fg
import prep

PAGES = {"redraft-qb": ("QB", "/nfl/rankings/qb-cheatsheets.php"), "redraft-rb": ("RB", "/nfl/rankings/ppr-rb-cheatsheets.php"),
         "redraft-wr": ("WR", "/nfl/rankings/ppr-wr-cheatsheets.php"), "redraft-te": ("TE", "/nfl/rankings/ppr-te-cheatsheets.php")}


def draft_ecr(parquet, ids_csv, games):
    d = pd.read_parquet(parquet)
    keep = np.zeros(len(d), bool)
    for pt, (_, pg) in PAGES.items():
        keep |= (d.page_type == pt).values & (d.fp_page == pg).values
    d = d[keep].copy()
    d["position"] = d.page_type.map(lambda x: PAGES[x][0])
    d["date"] = pd.to_datetime(d.scrape_date)
    g = games[games.game_type == "REG"]
    kick = pd.to_datetime(g.groupby("season").gameday.min())
    out = []
    for s, k in kick.items():
        x = d[(d.date <= k) & (d.date > k - pd.Timedelta(days=14))]
        if x.empty:
            continue
        x = x[x.date == x.date.max()].assign(season=s)
        out.append(x)
    d = pd.concat(out)
    ids = pd.read_csv(ids_csv, dtype=str)
    d["gsis_id"] = d["id"].astype(str).map(dict(zip(ids.fantasypros_id.dropna(), ids.loc[ids.fantasypros_id.notna(), "gsis_id"])))
    d = d[d.gsis_id.notna()].sort_values("ecr").drop_duplicates(["season", "position", "gsis_id"])
    d["ecr_rank"] = d.groupby(["season", "position"]).ecr.rank(method="first")
    return d[["season", "position", "gsis_id", "ecr_rank"]]


def main():
    preds, parquet, ids_csv, act = sys.argv[1:5]
    games = pd.read_csv(prep.os.path.join(prep.CACHE, "games.csv"))
    e = draft_ecr(parquet, ids_csv, games)
    a = pd.read_parquet(act)
    sp = a.groupby(["season", "position", "gsis_id"]).pts.sum().reset_index()
    p = pd.read_csv(preds, dtype={"sleeper_id": str})
    p = p[p.season.isin(e.season.unique())]
    r = [e.assign(expert="ECR", rank=e.ecr_rank)]
    o = p.assign(score=p.proj_half)
    o["rank"] = o.groupby(["season", "position"]).score.rank(ascending=False, method="first")
    r.append(o.assign(expert="Ours (model)"))
    ad = p[p.adp.notna()].assign(score=-p.adp)
    ad["rank"] = ad.groupby(["season", "position"]).score.rank(ascending=False, method="first")
    r.append(ad.assign(expert="ADP order"))
    cols = ["season", "position", "gsis_id", "expert", "rank"]
    g = fg.grade_draft(pd.concat([x[cols] for x in r]), sp, e)
    print(fg.summary(g).to_string(index=False))
    print(g.pivot_table(index="season", columns="expert", values="gap", aggfunc="sum").round(0).to_string())
    print(g.pivot_table(index="position", columns="expert", values="gap", aggfunc="sum").round(0).to_string())


if __name__ == "__main__":
    main()
