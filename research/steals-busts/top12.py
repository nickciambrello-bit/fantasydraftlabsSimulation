import json, pandas as pd, numpy as np
pd.set_option('display.width',250)
u=pd.read_pickle('/tmp/sd/breakout.pkl') if False else None
ps=pd.read_pickle('/tmp/sd/psf.pkl'); rows=pd.read_pickle('/tmp/sd/rows.pkl')
rows['sleeper_id']=pd.to_numeric(rows.sleeper_id,errors='coerce').astype('Int64').astype(str)
ext=['targets_sh1','carries_sh1','log_pick','draft_pick','tm_tgt_pg1']
ps=ps.drop(columns=[c for c in ext if c in ps]).merge(rows[['season','sleeper_id']+ext].drop_duplicates(['season','sleeper_id']),on=['season','sleeper_id'],how='left')
# last season's second-half ppg (weeks 9-17) from Sleeper weekly
late={}
for s in range(2019,2026):
    tot={};g={}
    for w in range(9,18):
        try: L=json.load(open(f'/tmp/sd/data/st-{s}-{w}.json'))
        except Exception: continue
        for x in L:
            p=(x.get('stats') or {}).get('pts_half_ppr')
            if p is None or not ((x['stats'].get('gp') or 0) or p): continue
            tot[x['player_id']]=tot.get(x['player_id'],0)+p; g[x['player_id']]=g.get(x['player_id'],0)+1
    for k in tot:
        if g[k]>=4: late[(s+1,k)]=tot[k]/g[k]
ps['late_ppg_prev']=[late.get((s,i),np.nan) for s,i in zip(ps.season,ps.sleeper_id)]
p=ps[ps.position.isin(['RB','WR','TE'])&(ps.pos_adp>12)&(ps.pos_adp<=48)&(ps.adp_rank<=220)].copy()
p.loc[p.position=='TE','pos_adp']=p.pos_adp  # TE included
p=p[~((p.position=='TE')&(p.pos_adp>24))]
p['hit']=(p.pos_finish<=12).astype(int)
p['team_rank']=ps[ps.adp_rank<=220].groupby(['season','team','position']).adp.rank(method='first').reindex(p.index)
p['band']=pd.cut(p.pos_adp,[12,24,36,48],labels=['13-24','25-36','37-48'])
vet=p.rookie==0
T={
 'Rookie':p.rookie==1,
 '2nd-year player':p.years_exp==1,
 '3rd-year player':p.years_exp==2,
 'Age 24 or younger':p.age<=24.5,
 'Age 28+':p.age>=27.5,
 'NFL 1st-round pick (first 3 yrs)':(p.years_exp<=2)&(p.draft_pick<=32),
 'NFL day-3 pick or undrafted (first 3 yrs)':(p.years_exp<=2)&((p.draft_pick>100)|p.draft_pick.isna()),
 'Team lost 30%+ of its targets/carries':np.where(p.position=='RB',p.vac_carries,p.vac_targets)>=0.30,
 'Listed #1 on depth chart':p.depth_rank==1,
 "Team's first player drafted at his position":p.team_rank==1,
 'New team (veteran)':vet&(p.same1==0),
 'New head coach':p.coach_change==1,
 'Coming off <10 games':vet&(p.g1<10),
 'Big usage share last year (WR/TE 20%+ targets, RB 45%+ carries)':np.where(p.position=='RB',p.carries_sh1>=0.45,p.targets_sh1>=0.20),
 'Strong 2nd half last year (wks 9-17 ppg beat full-season ppg by 20%+)':vet&(p.late_ppg_prev>=1.2*p.ppg1),
}
base=p.hit.mean()
print('universe',len(p),'hits',p.hit.sum(),'base rate %.3f'%base, p.groupby('band').hit.mean().round(3).to_dict(), p.groupby('position').hit.mean().round(3).to_dict())
out=[]
for k,m in T.items():
    m=pd.Series(m,index=p.index).fillna(False).astype(bool)
    # compare within band x position to control for price
    exp=p.groupby(['band','position']).hit.transform('mean')
    lift=(p.hit[m]-exp[m])
    bys=(p.hit-exp)[m].groupby(p.season[m]).mean()
    out.append(dict(trait=k,n=int(m.sum()),hits=int(p.hit[m].sum()),rate=round(p.hit[m].mean(),3),expected=round(exp[m].mean(),3),
        seasons_above=f"{int((bys>0).sum())}/{bys.size}",share_of_hits=round(p.hit[m].sum()/p.hit.sum(),2)))
print(pd.DataFrame(out).sort_values('rate',ascending=False).to_string())
c=['season','name','position','pos_adp','pos_finish','age','years_exp','draft_pick','depth_rank','team_rank','vac_targets','vac_carries','same1','g1']
print(p[p.hit==1].sort_values(['season','pos_adp'])[c].to_string())
p.to_pickle('/tmp/sd/top12.pkl')
