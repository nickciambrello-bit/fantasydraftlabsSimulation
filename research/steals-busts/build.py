import json, pandas as pd, numpy as np
D='/tmp/sd/data'
recs=[]
for s in range(2020,2027):
    adp={}; proj={}
    for x in json.load(open(f'{D}/proj-{s}.json')):
        st=x.get('stats') or {}
        a=st.get('adp_half_ppr',999)
        if a and a<999: adp[x['player_id']]=a
        proj[x['player_id']]=(st.get('pts_half_ppr'), x.get('position') or (x.get('player') or {}).get('position'))
    pts={}; gp={}; pos={}; wk={}
    for w in range(1,17):
        try: L=json.load(open(f'{D}/st-{s}-{w}.json'))
        except Exception: L=[]
        for x in L:
            st=x.get('stats') or {}; pid=x['player_id']
            p=st.get('pts_half_ppr')
            if p is None: continue
            pts[pid]=pts.get(pid,0)+p
            if st.get('gp',0) or st.get('gms_active',0) or p!=0: gp[pid]=gp.get(pid,0)+1
            pos[pid]=(x.get('player') or {}).get('position') or pos.get(pid)
            wk.setdefault(pid,[0]*16)[w-1]=p
    ids=set(adp)|set(pts)
    for pid in ids:
        recs.append(dict(season=s,sleeper_id=pid,adp=adp.get(pid,999),pts=pts.get(pid,0.0),games=gp.get(pid,0),
            proj=(proj.get(pid) or (None,None))[0],position=pos.get(pid) or (proj.get(pid) or (None,None))[1]))
df=pd.DataFrame(recs)
pl=json.load(open(f'{D}/players.json'))
df['name']=[ (pl.get(i) or {}).get('full_name') or (pl.get(i) or {}).get('last_name') or i for i in df.sleeper_id]
df['position']=[p or (pl.get(i) or {}).get('position') for p,i in zip(df.position,df.sleeper_id)]
df=df[df.position.isin(['QB','RB','WR','TE','K','DEF'])]
df.to_pickle('/tmp/sd/ps.pkl')
print(df.groupby('season').agg(n=('pts','size'),adp_n=('adp',lambda a:(a<999).sum())))
print(df[(df.season==2026)].sort_values('pts',ascending=False).head(8)[['name','position','adp','pts','games']])
