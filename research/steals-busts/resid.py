import sys; sys.path.insert(0,'/tmp/sd/scripts')
from common import *
pd.set_option('display.width',250)
ps=pd.read_pickle('/tmp/sd/psf.pkl')
p=ps[ps.position.isin(['QB','RB','WR','TE'])&(ps.adp_rank<=200)].copy()
p['prk']=p.pos_adp
mk=pd.Series(np.nan,index=p.index)
for s in p.season.unique():
    o=p[p.season!=s].groupby(['position','prk']).pts.mean()
    sm=o.groupby(level=0).transform(lambda x:x.rolling(7,center=True,min_periods=1).mean())
    t=p[p.season==s]; mk.loc[t.index]=[sm.get((a,b),np.nan) for a,b in zip(t.position,t.prk)]
p['market']=mk; p['resid']=p.pts-p.market
p['hurt']=p.games<=11
vet=p.rookie==0
p['missed_last']=vet&(p.g1<10)
p['late_rookie']=(p.rookie==1)&(p.adp_rank>84)
p['early_rookie']=(p.rookie==1)&(p.adp_rank<=84)
p['old']=np.select([p.position=='RB',p.position=='QB'],[p.age>=28,p.age>=33],p.age>=30)&vet
p['new_team']=vet&(p.same1==0)&(p.g1>0)
p['late_qb']=(p.position=='QB')&(p.adp_rank>100)
p['early_qb']=(p.position=='QB')&(p.adp_rank<=60)
p['late_te']=(p.position=='TE')&(p.adp_rank>90)
p['second_year']=p.years_exp==1
p['repeat_missed']=vet&(p.g1<14)&(p.g2<14)
p['pace_hot']=vet&(p.ppg1*15>p.market*1.25)&(p.g1>=10)   # last season pace well above price
p['pace_cold']=vet&(p.ppg1*15<p.market*0.8)&(p.g1>=10)
p['coach_change']=p.coach_change==1
p.to_pickle('/tmp/sd/pr.pkl')
feats=['missed_last','late_rookie','early_rookie','old','new_team','coach_change','late_qb','early_qb','late_te','second_year','repeat_missed','pace_hot','pace_cold']
print('players per season', p.groupby('season').size().to_dict())
out=[]
for f in feats:
    g=p.groupby(['season',p[f]]).resid.mean().unstack()
    d=(g[True]-g[False]) if True in g else None
    hr=p.groupby(p[f]).hurt.mean()
    out.append(dict(feat=f,n=int(p[f].sum()),avg=round(d.mean(),1),**{str(k):round(v,1) for k,v in d.items()},
        same_sign=int((np.sign(d)==np.sign(d.mean())).sum()),hurt_rate=round(hr.get(True,np.nan),2),hurt_else=round(hr.get(False,np.nan),2)))
print(pd.DataFrame(out).to_string())
# position x round resid
p['rd']=pd.cut(p.adp_rank,[0,36,84,144,200],labels=['1-3','4-7','8-12','13+'])
print(p.groupby(['position','rd']).resid.mean().unstack().round(1))
print(p.groupby(['season','position']).resid.mean().unstack().round(1))
