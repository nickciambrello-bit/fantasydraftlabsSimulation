import json, pandas as pd, numpy as np
p=pd.read_pickle('/tmp/sd/pr.pkl'); rows=pd.read_pickle('/tmp/sd/rows.pkl')
p['ratio']=p.resid/p.market.clip(lower=20)
p['rm']=p.repeat_missed&~p.missed_last
rows['sid']=pd.to_numeric(rows.sleeper_id,errors='coerce').astype('Int64').astype(str)
rows['rm']=(rows.rookie==0)&(rows.g1>=10)&(rows.g1<14)&(rows.g2<14)
base=json.load(open('/tmp/sd/attrs-half.json'))
for strength in (0.5,1.0):
    out={}
    for S in range(2022,2027):
        o=p[p.season!=S]; f=1+o[o.rm].ratio.mean(); f=1-(1-f)*strength
        if strength==1.0: print(S,'repeat-missed factor %.3f'%f)
        d=base[str(S)]
        r=rows[(rows.season==S)&rows.rm]
        for sid in r.sid:
            if sid in d: d[sid]=dict(d[sid],f_sig=round(f,3))
        out[str(S)]=d
    json.dump(out,open(f'/tmp/sd/attrs-half_rm{int(strength*100)}.json','w'))
