"""Where is the market (Sleeper ADP) systematically wrong? Prints, by player group and season, how many
half-PPR points players scored above or below what their ADP price implied (the market curve built
from OTHER seasons), and writes draft-day player flags with leave-one-season-out price factors for
research/many-leagues/replay.py --attrs and patterns.py --attrs.

  python packages/projections/scripts/market_edges.py SEASON_PREDS.csv OUT_FLAGS.json
(SEASON_PREDS.csv from backtest_season.py.) Results: docs/backtests/what-beats-adp.md
"""
import os, numpy as np, pandas as pd, warnings, sys
warnings.filterwarnings('ignore')
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..')); sys.path.insert(0, os.path.dirname(__file__))
from backtest_season import market_curve
from fdl_proj.dataset import build_table
rows, _, ps, ts = build_table(2015, 2025, 2012)
p=pd.read_csv(sys.argv[1],dtype={'sleeper_id':str})
p=p[p.season>=2020].reset_index(drop=True)
p['market']=market_curve(p)
p=p[(p.adp<=180)&p.market.notna()].copy()
f=rows[['season','gsis_id','rookie','g1','same1','coach_change','vac_targets','vac_carries','draft_pick','ppg1','ppg_w','use_rank','on_chart','qb_ypa']]
p=p.merge(f,on=['season','gsis_id'],how='left')
p['resid']=p.actual_half-p.market
p['ours_minus_mkt']=p.proj_half-p.market
p['team_change']=(p.same1==0)&(p.rookie==0)&(p.g1>0)
p['missed_time']=(p.rookie==0)&(p.g1<10)
p['age_bucket']=pd.cut(p.age,[0,23.5,25.5,27.5,29.5,40],labels=['<=23','24-25','26-27','28-29','30+'])
p['rd']=pd.cut(p.adp,[0,36,84,180],labels=['rds1-3','rds4-7','rds8-15'])
p['ppg_vs_mkt']=(p.ppg1*15-p.market)  # last season pace vs price
def show(name, mask_or_col):
    print('\n==',name)
    g=p.groupby([mask_or_col,'season']).resid.mean().unstack()
    n=p.groupby(mask_or_col).size()
    g['avg']=g.mean(1); g['n']=n; print(g.round(1).to_string())
for col in ['rookie','team_change','missed_time','coach_change','age_bucket']:
    show(col,col)
for pos in ['RB','WR','TE','QB']:
    show(f'{pos} age', p.age_bucket.where(p.position==pos))
show('rookie by round', p.rd.astype(str)+np.where(p.rookie==1,' rookie',' vet'))
p['pos_rd']=p.position+' '+p.rd.astype(str); show('position x round', 'pos_rd')
p['om']=pd.qcut(p.ours_minus_mkt,5,labels=['ours<<mkt','ours<mkt','~','ours>mkt','ours>>mkt']); show('our projection vs market','om')
p['pv']=pd.qcut(p.ppg_vs_mkt.fillna(0),5,labels=['pace<<price','<','~','>','pace>>price']); show('last-season pace vs price (vets)', p.pv.where(p.rookie==0))
p['vac']=pd.qcut(p.vac_targets,3,labels=['team lost few targets','mid','team lost many targets']); show('vacated targets (WR/TE)', p.vac.where(p.position.isin(['WR','TE'])))

# ---- leave-one-season-out price adjustments, exported for the replay ----
import json
p['ratio']=p.resid/p.market.clip(lower=20)
p['late_rookie']=(p.rookie==1)&(p.adp>84)
out={}
for S in range(2020,2026):
    o=p[p.season!=S]
    fm=1+o[o.missed_time].ratio.mean(); fr=1+o[o.late_rookie].ratio.mean()
    print(S,'missed-time factor %.3f late-rookie factor %.3f'%(fm,fr))
    allrows=rows[rows.season==S].copy()
    allrows['sid']=pd.to_numeric(allrows.sleeper_id,errors='coerce').astype('Int64').astype(str)
    d={}
    for sid,rk,g1 in zip(allrows.sid,allrows.rookie,allrows.g1):
        if sid=='<NA>': continue
        mt=(rk==0) and (g1<10)
        d[sid]={'missed':int(mt),'rookie':int(rk==1),'f_missed':round(fm,3),'f_rookie':round(fr,3)}
    out[str(S)]=d
json.dump(out,open(sys.argv[2],'w'))
