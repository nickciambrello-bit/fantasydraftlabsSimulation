import json, pandas as pd, numpy as np
p=pd.read_pickle('/tmp/sd/pr.pkl')
rows=pd.read_pickle('/tmp/sd/rows.pkl')
p['ratio']=p.resid/p.market.clip(lower=20)
p['late_rookie']=p.late_rookie
v=(p.rookie==0)&(p.g1>=10)
p['pr']=np.where(v,p.ppg1*15/p.market.clip(lower=30),np.nan)
cut=1.55
p['hot']=p.pr>cut
rows['sid']=pd.to_numeric(rows.sleeper_id,errors='coerce').astype('Int64').astype(str)
# for flags in all rows we need market too: hot flag needs market -> only players in p (ADP top 200)
hot=set(zip(p.season[p.hot],p.sleeper_id[p.hot]))
variants={'half':(0.5,False),'full':(1.0,False),'half_hot':(0.5,True)}
for name,(strength,usehot) in variants.items():
    out={}
    for S in range(2022,2027):
        o=p[p.season!=S]
        fm=1+o[o.missed_last].ratio.mean(); fr=1+o[o.late_rookie].ratio.mean(); fh=1+o[o.hot].ratio.mean()
        part=lambda f:1-(1-f)*strength
        d={}
        for sid,rk,g1 in zip(rows.sid[rows.season==S],rows.rookie[rows.season==S],rows.g1[rows.season==S]):
            if sid=='<NA>': continue
            a={'missed':int(rk==0 and g1<10),'rookie':int(rk==1),'f_missed':round(part(fm),3),'f_rookie':round(part(fr),3)}
            if usehot and (S,sid) in hot: a['f_sig']=round(part(fh),3)
            d[sid]=a
        out[str(S)]=d
        if name=='full': print(S,'missed %.3f rookie %.3f hot %.3f'%(fm,fr,fh))
    json.dump(out,open(f'/tmp/sd/attrs-{name}.json','w'))
