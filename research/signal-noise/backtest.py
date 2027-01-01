"""Signal or noise? backtest: after a few weeks, which part of a player's surprise carries into the rest of the season.

  python research/signal-noise/backtest.py DATA_DIR OUT.md [OUT.json]

DATA_DIR has stats.csv and projections.csv from fetch.py. Half-PPR. Weeks 1-17 (2026: 1-16, the weeks played so far).

For each player and checkpoint (after week 3, 5, 7, 9, 11, 13) it splits "points per game so far minus what we
expected before week 1" into three parts:
  usage:       extra (or fewer) opportunities x the points per opportunity we expected
               (QB pass attempts + carries, RB carries + targets, WR/TE targets + carries)
  touchdowns:  touchdown points minus expected touchdown points
  efficiency:  everything else (yards and catches per opportunity)
and checks how much of each part shows up again over the rest of the season.
Only what was known at each checkpoint is used; the persistence factors are fitted leaving one season out.
"""
import json, sys
import numpy as np
import pandas as pd

DATA, OUT = sys.argv[1], sys.argv[2]
OUT_JSON = sys.argv[3] if len(sys.argv) > 3 else None
CHECKS = [3, 5, 7, 9, 11, 13]
LAST = {2026: 16}

def pts(d):
    return (d.pass_yd * 0.04 + d.pass_td * 4 - d.pass_int + d.rush_yd * 0.1 + d.rush_td * 6 + d.rec * 0.5 + d.rec_yd * 0.1
            + d.rec_td * 6 - d.fum_lost * 2 + 2 * (d.pass_2pt + d.rush_2pt + d.rec_2pt))

def td_pts(d):
    return d.pass_td * 4 + (d.rush_td + d.rec_td) * 6

def opps(d):
    qb = d.pos == "QB"
    rb = d.pos == "RB"
    return np.where(qb, d.pass_att + d.rush_att, np.where(rb, d.rush_att + d.rec_tgt, d.rec_tgt + d.rush_att))

st = pd.read_csv(f"{DATA}/stats.csv", dtype={"id": str})
pr = pd.read_csv(f"{DATA}/projections.csv", dtype={"id": str})
for d in (st, pr):
    d["pts"] = pts(d)
    d["td"] = td_pts(d)
    d["opp"] = opps(d)
    d["last"] = d.season.map(LAST).fillna(17)
st = st[(st.week <= st["last"]) & (st.gp > 0)]
pr = pr[pr.week <= pr["last"]]

# What we expected before the season: his week 1 projection (if he wasn't projected to play week 1, his first
# projected game in weeks 2-3, e.g. back from a week 1 injury).
pre = pr[(pr.week <= 3) & (pr.pts >= 5)].sort_values("week").drop_duplicates(["season", "id"])[["season", "id", "pos", "pts", "td", "opp"]].rename(columns={"pts": "E", "td": "E_td", "opp": "E_o"})
pre = pre[pre.E_o > 0]

rows = []
for season, g in st.groupby("season"):
    p0 = pre[pre.season == season].set_index("id")
    prs = pr[pr.season == season]
    last = LAST.get(season, 17)
    for k in CHECKS:
        early = g[(g.week <= k) & g.id.isin(p0.index)]
        late = g[(g.week > k) & g.id.isin(p0.index)]
        a = early.groupby("id").agg(n=("pts", "size"), A=("pts", "mean"), A_td=("td", "mean"), A_o=("opp", "mean"),
                                   snap=("off_snp", "sum"), tsnap=("tm_off_snp", "sum"))
        b = late.groupby("id").agg(m=("pts", "size"), R=("pts", "mean"))
        # What the projections said next week (Sleeper's stored projection for week k+1): "what to believe now".
        nxt = prs[(prs.week == k + 1)].set_index("id").pts.rename("P")
        # Rest-of-season average of the stored weekly projections (each made before its own game).
        ros_p = prs[(prs.week > k)].groupby("id").pts.mean().rename("Pros")
        j = a.join(b, how="inner").join(p0, how="inner").join(nxt).join(ros_p)
        j = j[(j.n >= 3) & (j.m >= 4)]
        j["season"], j["k"] = season, k
        rows.append(j.reset_index())
df = pd.concat(rows, ignore_index=True)
df["E_ntd"] = df.E - df.E_td
df["gap"] = df.A - df.E
df["usage"] = (df.A_o - df.E_o) * df.E_ntd / df.E_o
df["tds"] = df.A_td - df.E_td
df["eff"] = df.gap - df.usage - df.tds
df["y"] = df.R - df.E
df["snap_pct"] = np.where(df.tsnap > 0, df.snap / df.tsnap.replace(0, np.nan), np.nan)
seasons = sorted(df.season.unique())
PARTS = ["usage", "eff", "tds"]

def fit(d):
    X = d[PARTS].to_numpy()
    X = np.column_stack([X, np.ones(len(d))])
    coef, *_ = np.linalg.lstsq(X, d.y.to_numpy(), rcond=None)
    return coef

# The card's factors: one set per position and stage of the season (after weeks 3-5, 7-9, 11-13), each
# kept between 0 and 1. Graded leaving one season out.
BANDS = {3: 3, 5: 3, 7: 7, 9: 7, 11: 11, 13: 11}
df["band"] = df.k.map(BANDS)

def card_fit(d):
    c = fit(d)
    return np.concatenate([np.clip(c[:3], 0, 1), c[3:]])

df["pred_fit"] = np.nan
coefs = {}
for s in seasons:
    tr = df[df.season != s]
    coefs[s] = fit(tr)
    for (pos, band), te in df[df.season == s].groupby(["pos", "band"]):
        c = card_fit(tr[(tr.pos == pos) & (tr.band == band)])
        df.loc[te.index, "pred_fit"] = te.E + te[PARTS].to_numpy() @ c[:3] + c[3]
by_k = {k: fit(df[df.k == k]) for k in CHECKS}
card = {p: {b: card_fit(df[(df.pos == p) & (df.band == b)]) for b in sorted(set(BANDS.values()))} for p in ["QB", "RB", "WR", "TE"]}
full = fit(df)
by_pos = {p: fit(df[df.pos == p]) for p in ["QB", "RB", "WR", "TE"]}

def rmse(a, b):
    m = a.notna() & b.notna()
    return float(np.sqrt(np.mean((a[m] - b[m]) ** 2)))

# Labels shown on the card (simple, no fitting): which part explains most of the surprise.
def label(r):
    if abs(r.gap) < 2:
        return "on track"
    sgn = np.sign(r.gap)
    u, t = r.usage * sgn, r.tds * sgn
    if u >= 0.5 * abs(r.gap) and u >= t:
        return "usage"
    if t >= 0.5 * abs(r.gap) and t > u:
        return "touchdowns"
    return "mixed"
df["label"] = df.apply(label, axis=1)

def keep(d):
    """Share of the early surprise that showed up again over the rest of the season (sign-adjusted)."""
    if not len(d):
        return np.nan
    sgn = np.sign(d.gap)
    return float((d.y * sgn).mean() / d.gap.abs().mean())

lines = []
P = lines.append
P("## Results (generated by research/signal-noise/backtest.py)\n")
P(f"Player-checkpoints: {len(df):,} ({df.groupby(['season','id']).ngroups:,} player-seasons), seasons {seasons[0]}-{seasons[-1]}, checkpoints after weeks {', '.join(map(str, CHECKS))}.\n")
P("### How much of each part carries into the rest of the season\n")
P("Factor = points per game over the rest of the season for each 1 point per game of that part so far (1.0 = all of it sticks, 0 = none). Fitted on all seasons; by season = fitted leaving that season out.\n")
P("| | Usage | Efficiency | Touchdowns |")
P("|---|---|---|---|")
P(f"| All | {full[0]:.2f} | {full[1]:.2f} | {full[2]:.2f} |")
for p, c in by_pos.items():
    P(f"| {p} | {c[0]:.2f} | {c[1]:.2f} | {c[2]:.2f} |")
for s in seasons:
    c = coefs[s]
    P(f"| Without {s} | {c[0]:.2f} | {c[1]:.2f} | {c[2]:.2f} |")
P("")
P("### By checkpoint\n")
P("| After week | Player-checkpoints | Usage | Efficiency | Touchdowns |")
P("|---|---|---|---|---|")
for k in CHECKS:
    c = by_k[k]
    P(f"| {k} | {int((df.k == k).sum()):,} | {c[0]:.2f} | {c[1]:.2f} | {c[2]:.2f} |")
P("")
P("### The card's labels: how much of the surprise stuck, by label\n")
P("Players whose points per game so far were 2+ away from what we expected. \"Kept\" = the share of that gap still there over the rest of the season.\n")
labs = ["usage", "mixed", "touchdowns"]
P("| Season | " + " | ".join(f"{l} (n) | {l} kept" for l in labs) + " |")
P("|---|" + "---|---|" * len(labs))
wins = 0
for s in seasons + ["All"]:
    d = df if s == "All" else df[df.season == s]
    cells = []
    for l in labs:
        x = d[d.label == l]
        cells += [f"{len(x):,}", f"{keep(x):.0%}"]
    if s != "All" and keep(d[d.label == "usage"]) > keep(d[d.label == "touchdowns"]):
        wins += 1
    P(f"| {s} | " + " | ".join(cells) + " |")
P(f"\nUsage-driven surprises kept more than touchdown-driven ones in {wins} of {len(seasons)} seasons.\n")
P("Same split, over- vs under-performers (all seasons):\n")
P("| Label | Ahead of expectations: n, kept | Behind: n, kept |")
P("|---|---|---|")
for l in labs:
    up, dn = df[(df.label == l) & (df.gap > 0)], df[(df.label == l) & (df.gap < 0)]
    P(f"| {l} | {len(up):,}, {keep(up):.0%} | {len(dn):,}, {keep(dn):.0%} |")
P("")
P("### What to believe now: predicting the rest-of-season points per game\n")
P("Typical miss (RMSE, points per game) over the same player-checkpoints. Lower is better.\n")
cands = {
    "Preseason expectation (week 1 projection)": "E",
    "Season average so far": "A",
    "Believe now (card factors, fitted without that season)": "pred_fit",
    "Next week's projection (what the app shows)": "P",
}
P("| Season | " + " | ".join(cands) + " |")
P("|---|" + "---|" * len(cands))
beat = 0
for s in seasons + ["All"]:
    d = df if s == "All" else df[df.season == s]
    d = d[d.P.notna()]
    vals = {n: rmse(d[c], d.R) for n, c in cands.items()}
    if s != "All" and vals["Next week's projection (what the app shows)"] <= vals["Believe now (card factors, fitted without that season)"]:
        beat += 1
    P(f"| {s} | " + " | ".join(f"{v:.2f}" for v in vals.values()) + " |")
P(f"\nNext week's projection was as good as or better than 'Believe now' in {beat} of {len(seasons)} seasons.\n")
P("### The card's factors (by position and stage of the season, kept between 0 and 1)\n")
P("| Position | From week | Usage | Efficiency | Touchdowns |")
P("|---|---|---|---|---|")
for p, bs in card.items():
    for b, c in bs.items():
        P(f"| {p} | {b + 1} | {c[0]:.2f} | {c[1]:.2f} | {c[2]:.2f} |")
open(OUT, "w").write("\n".join(lines) + "\n")
print("\n".join(lines[-14:]))
if OUT_JSON:
    json.dump({"note": "Signal or noise? card (lib/signalNoise.ts): share of each part of a player's surprise that carried into the rest of the season, by position and weeks played. From research/signal-noise/backtest.py on Sleeper weekly stats + stored projections, 2021-2026. Explanation only.",
               "seasons": [int(s) for s in seasons],
               "byPosition": {p: [{"afterWeek": int(b), "usage": round(float(c[0]), 2), "efficiency": round(float(c[1]), 2), "touchdowns": round(float(c[2]), 2), "base": round(float(c[3]), 2)} for b, c in bs.items()] for p, bs in card.items()}},
              open(OUT_JSON, "w"), indent=1)
