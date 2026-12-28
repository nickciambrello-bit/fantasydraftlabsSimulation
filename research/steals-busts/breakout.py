import pandas as pd, numpy as np, warnings; warnings.filterwarnings('ignore')
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score, log_loss
pd.set_option('display.width',250)
ps=pd.read_pickle('/tmp/sd/psf.pkl'); rows=pd.read_pickle('/tmp/sd/rows.pkl')
rows['sleeper_id']=pd.to_numeric(rows.sleeper_id,errors='coerce').astype('Int64').astype(str)
extra=['targets_sh1','carries_sh1','attempts_sh1','targets_pg1','carries_pg1','use_rank','on_chart','log_pick','g2']
ps=ps.merge(rows[['season','sleeper_id']+extra].drop_duplicates(['season','sleeper_id']),on=['season','sleeper_id'],how='left')
CUT={'QB':12,'RB':24,'WR':36,'TE':12}
p=ps[ps.position.isin(CUT)&(ps.adp_rank<=200)].copy()
# team pecking order by ADP within position (draft-day)
p['team_rank']=p.groupby(['season','team','position']).adp.rank(method='first')
best=p[p.team_rank==1][['season','team','position','pos_adp']].rename(columns={'pos_adp':'top_pos_adp'})
p=p.merge(best,on=['season','team','position'],how='left'); p['gap_to_top']=np.log1p(p.pos_adp)-np.log1p(p.top_pos_adp)
p['cut']=p.position.map(CUT)
u=p[p.pos_adp>p.cut].copy()
u['y']=(u.pos_finish<=u.cut).astype(int)
print('universe',len(u),'breakout rate',u.y.mean().round(3), u.groupby('season').y.mean().round(2).to_dict())
u['lpa']=np.log(u.pos_adp/u.cut)
u['yr2']=(u.years_exp==1).astype(float); u['short']=((u.rookie==0)&(u.g1<10)).astype(float)
u['newteam']=((u.rookie==0)&(u.same1==0)).astype(float)
u['cap']=np.where(u.years_exp<=2,u.log_pick,np.nan)
u['opp']=np.where(u.position=='RB',u.vac_carries,u.vac_targets)
u['share1']=np.where(u.position=='RB',u.carries_sh1,np.where(u.position=='QB',u.attempts_sh1,u.targets_sh1))
u['depth1']=(u.depth_rank==1).astype(float)
u['teamtop']=(u.team_rank==1).astype(float)
for pos in CUT: u['is_'+pos]=(u.position==pos).astype(float)
base=['lpa','is_QB','is_RB','is_TE']
feats=base+['age','rookie','yr2','short','newteam','coach_change','cap','opp','share1','depth1','teamtop','gap_to_top','ppg1']
def prep(df,cols,ref):
    X=df[cols].astype(float).copy()
    for c in cols:
        if X[c].isna().any() or ref[c].isna().any():
            X[c+'_na']=X[c].isna().astype(float); X[c]=X[c].fillna(ref[c].median())
    return X
res=[]; u['p_base']=np.nan; u['p_full']=np.nan
for s in sorted(u.season.unique()):
    tr,te=u[u.season!=s],u[u.season==s]
    for name,cols in [('base',base),('full',feats)]:
        Xtr=prep(tr,cols,tr); Xte=prep(te,cols,tr).reindex(columns=Xtr.columns,fill_value=0)
        mu,sd=Xtr.mean(),Xtr.std().replace(0,1)
        m=LogisticRegression(C=0.5,max_iter=2000).fit((Xtr-mu)/sd,tr.y)
        u.loc[te.index,'p_'+name]=m.predict_proba((Xte-mu)/sd)[:,1]
for s,g in u.groupby('season'):
    r={'season':s,'n':len(g),'breakouts':int(g.y.sum())}
    for n in ['base','full']:
        r['auc_'+n]=round(roc_auc_score(g.y,g['p_'+n]),3); r['ll_'+n]=round(log_loss(g.y,g['p_'+n]),4)
        r['top15_'+n]=int(g.nlargest(15,'p_'+n).y.sum())
    res.append(r)
R=pd.DataFrame(res); print(R.to_string()); print(R.mean(numeric_only=True).round(3).to_dict())
# coefficients on all data
X=prep(u,feats,u); mu,sd=X.mean(),X.std().replace(0,1)
m=LogisticRegression(C=0.5,max_iter=2000).fit((X-mu)/sd,u.y)
print(pd.Series(m.coef_[0],index=X.columns).round(2).sort_values().to_string())
u.to_pickle('/tmp/sd/breakout.pkl')
