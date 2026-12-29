import pandas as pd, numpy as np
pd.set_option('display.width',250)
p=pd.read_pickle('/tmp/sd/pr.pkl')
v=p[(p.rookie==0)&(p.g1>=10)].copy()
v['ratio']=v.ppg1*15/v.market.clip(lower=30)
v['q']=v.groupby('season').ratio.transform(lambda x: pd.qcut(x,5,labels=False))
print(v.groupby(['q','season']).resid.mean().unstack().round(1).assign(avg=lambda d:d.mean(1)))
print(v.groupby('q').ratio.median().round(2).to_dict())
print(v.groupby(['q','position']).resid.mean().unstack().round(1))
# repeat missed beyond missed_last
w=p[(p.rookie==0)&(p.g1>=10)]
print('missed 2 seasons ago only (g1>=10, g2<10):', w.groupby(['season',w.g2<10]).resid.mean().unstack().round(1).to_dict())
print('g1 10-13:', w.groupby(['season',w.g1<14]).resid.mean().unstack().round(1).to_dict())
