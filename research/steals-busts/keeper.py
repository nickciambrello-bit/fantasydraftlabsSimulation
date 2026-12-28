import json, pandas as pd, numpy as np
pd.set_option('display.width',250)
ps=pd.read_pickle('/tmp/sd/psf.pkl')
skill=ps.position.isin(['QB','RB','WR','TE'])
# pick-value curve: avg VOR by overall ADP rank (2020-2026), smoothed, non-increasing
a=ps[ps.adp_rank<=260].groupby('adp_rank').vor.mean()
v=a.rolling(9,center=True,min_periods=1).mean().values.copy()
for k in range(1,len(v)): v[k]=min(v[k],v[k-1])
V=lambda r: v[int(min(max(r,1),len(v)))-1]
json.dump([round(x,2) for x in v],open('/tmp/sd/pickcurve.json','w'))
nxt=ps[['season','sleeper_id','adp_rank']].copy(); nxt['season']-=1; nxt=nxt.rename(columns={'adp_rank':'next_rank'})
p=ps[skill&(ps.adp_rank<=200)&(ps.season<=2025)].merge(nxt,on=['season','sleeper_id'],how='left')
p['rnd']=np.ceil(p.adp_rank/12)
slot=(p.rnd-1)*12+6.5
p['surplus']=[max(0,V(n)-V(s)) if n==n else 0 for n,s in zip(p.next_rank,slot)]
p['keepable']=p.surplus>0
p['rb']=pd.cut(p.rnd,[0,3,6,9,12,17],labels=['1-3','4-6','7-9','10-12','13+'])
p['ag']=pd.cut(p.age,[0,23.5,25.5,27.5,40],labels=['<=23','24-25','26-27','28+'])
print('mean keeper surplus (season VOR pts) by round band'); print(p.groupby(['rb','season']).surplus.mean().unstack().round(1))
print(p.groupby(['rb','ag']).surplus.mean().unstack().round(1))
print(p.groupby(['rb','position']).surplus.mean().unstack().round(1))
print('rookie', p.groupby(['rb','rookie']).surplus.mean().unstack().round(1))
# does this season's ADP already "pay" for it? compare surplus vs this-season resid
p.to_pickle('/tmp/sd/keep.pkl')
print('top surplus examples'); print(p.nlargest(12,'surplus')[['season','name','position','adp_rank','next_rank','surplus','age']].to_string())
