import json, pandas as pd, numpy as np
D='/tmp/sd/data'
LEAGUES={2026:'1366915864577708032',2025:'1235663542716223488',2024:'1111493760283688960',2023:'919694018097868800',2022:'835273157333061632'}
START={'QB':12,'RB':24,'WR':36,'TE':12,'K':12,'DEF':12}
def add_vor(df):
    """Points over replacement for a 12-team QB/2RB/3WR/TE/FLEX/K/DEF lineup; finish rank = hindsight re-draft order."""
    out=[]
    for s,g in df.groupby('season'):
        g=g.copy(); n={}
        starters=set()
        for p,k in START.items():
            starters|=set(g[g.position==p].nlargest(k,'pts').index)
        flex=g[g.position.isin(['RB','WR','TE'])&~g.index.isin(starters)].nlargest(12,'pts')
        starters|=set(flex.index)
        repl={}
        for p in START:
            gp=g[(g.position==p)&~g.index.isin(starters)]
            repl[p]=gp.pts.nlargest(3).mean() if len(gp) else 0
        g['repl']=g.position.map(repl); g['vor']=g.pts-g.repl
        g['finish']=g.vor.rank(ascending=False,method='first')
        g['adp_rank']=g.adp.where(g.adp<999).rank(method='first')
        g['pos_finish']=g.groupby('position').pts.rank(ascending=False,method='first')
        g['pos_adp']=g.adp.where(g.adp<999).groupby(g.position).rank(method='first')
        out.append(g)
    return pd.concat(out)
def jando_picks():
    rows=[]
    for s,L in LEAGUES.items():
        for p in json.load(open(f'{D}/picks-{L}.json')):
            rows.append(dict(season=s,sleeper_id=p['player_id'],pick=p['pick_no'],round=p['round'],keeper=bool(p.get('is_keeper')),roster_id=p['roster_id'],picked_by=p['picked_by']))
    return pd.DataFrame(rows)
