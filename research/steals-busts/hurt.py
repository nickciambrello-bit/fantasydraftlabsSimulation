import pandas as pd, numpy as np
p=pd.read_pickle('/tmp/sd/pr.pkl')
p=p[p.adp_rank<=144]
print('hurt rate (<=11 of 16 wks) by pos x season'); print(p.groupby(['position','season']).hurt.mean().unstack().round(2))
v=p[p.rookie==0]
v['agegrp']=pd.cut(v.age,[0,24.5,26.5,28.5,30.5,45])
print(v.groupby(['position','agegrp']).hurt.mean().unstack().round(2))
print('hurt rate by games last season', v.groupby(pd.cut(v.g1,[-1,9,13,20])).hurt.mean().round(2).to_dict())
# points lost to injury among busts vs healthy busts: per-game version
h=p[p.games>=12]
print('healthy players: share finishing 12+ spots below ADP', ((h.adp_rank.clip(upper=250)-h.finish.clip(upper=250))<=-12).mean().round(2))
print('all: share', ((p.adp_rank.clip(upper=250)-p.finish.clip(upper=250))<=-12).mean().round(2), 'share steals', ((p.adp_rank.clip(upper=250)-p.finish.clip(upper=250))>=12).mean().round(2))
