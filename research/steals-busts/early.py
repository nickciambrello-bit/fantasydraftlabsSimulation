import json, pandas as pd, numpy as np
from sklearn.metrics import roc_auc_score
u=pd.read_pickle('/tmp/sd/breakout_lean.pkl')
CUT={'QB':12,'RB':24,'WR':36,'TE':12}
rows=[]
for s in range(2020,2027):
    e={};l={};pos={}
    for w in range(1,17):
        for x in json.load(open(f'/tmp/sd/data/st-{s}-{w}.json')):
            p=(x.get('stats') or {}).get('pts_half_ppr')
            if p is None: continue
            d=e if w<=3 else l; d[x['player_id']]=d.get(x['player_id'],0)+p
            pos[x['player_id']]=(x.get('player') or {}).get('position')
    df=pd.DataFrame({'sleeper_id':list(pos),'position':list(pos.values())}); df['early']=df.sleeper_id.map(e).fillna(0); df['late']=df.sleeper_id.map(l).fillna(0); df['season']=s
    df=df[df.position.isin(CUT)]
    df['early_rank']=df.groupby('position').early.rank(ascending=False); df['late_rank']=df.groupby('position').late.rank(ascending=False)
    rows.append(df)
E=pd.concat(rows)
m=u.merge(E[['season','sleeper_id','early_rank','late_rank']],on=['season','sleeper_id'])
m['y2']=(m.late_rank<=m.cut).astype(int)
print('n',len(m))
print('AUC predicting starter finish in weeks 4-16: preseason ADP only %.3f, preseason model %.3f, weeks 1-3 points %.3f'%(roc_auc_score(m.y2,m.p_base),roc_auc_score(m.y2,m.p_full),roc_auc_score(m.y2,-m.early_rank)))
m['hot']=m.early_rank<=m.cut
print('hit rate: started hot (wks1-3 inside starter range) %.2f vs not %.2f; share of eventual breakouts that started hot %.2f'%(m[m.hot].y2.mean(),m[~m.hot].y2.mean(),m[m.y2==1].hot.mean()))
print(m[m.hot].groupby('season').y2.mean().round(2).to_dict())
for n in ['Chuba Hubbard','Matthew Golden','Khalil Shakir','Isaiah Likely','Brock Purdy']:
    x=m[(m.season==2026)&(m.name==n)]
    if len(x): print(n,'weeks 1-3 rank',int(x.early_rank.iloc[0]),x.position.iloc[0])
x=m[(m.season==2024)&(m.name=='Bucky Irving')]; print('Bucky 2024 wks1-3 rank',int(x.early_rank.iloc[0]))
