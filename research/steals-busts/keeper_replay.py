"""Replay real 12-team drafts; grade = this season (wks 1-14) + next season's best keeper surplus under JandO rules."""
import sys, json, math, random
sys.path.insert(0,'/home/user/fantasydraftlabssimulation/research/many-leagues')
import numpy as np, pandas as pd
import replay as R
from common import Bot, season_score, slots_of
from collections import defaultdict
from multiprocessing import Pool
V=np.array(json.load(open('/tmp/sd/pickcurve.json')))
def Vf(r): return V[int(min(max(r,1),len(V)))-1]
keep=pd.read_pickle('/tmp/sd/keep.pkl')
rows=pd.read_pickle('/tmp/sd/rows.pkl'); rows['sid']=pd.to_numeric(rows.sleeper_id,errors='coerce').astype('Int64').astype(str)
age={(s,i):a for s,i,a in zip(rows.season,rows.sid,rows.age)}
def band(rnd): return 0 if rnd<=3 else 1 if rnd<=6 else 2 if rnd<=9 else 3 if rnd<=12 else 4
keep['band']=keep.rnd.map(band); keep['grp']=np.where(keep.rookie==1,'rookie',np.where(keep.age<=24.5,'young','vet'))
LAMS=[float(x) for x in sys.argv[2].split(',')] if len(sys.argv)>2 else [0.5,1.0]
SEASONS=[2022,2023,2024,2025]
G={}
def setup():
    raw,ctxs=R.build_contexts(sys.argv[1],SEASONS+[2026],None,json.load(open('/tmp/sd/attrs-half.json')))
    for key,c in ctxs.items():
        s=key[0]
        if s==2026: continue
        tab=keep[keep.season!=s].groupby(['band','grp']).surplus.mean()
        nxt_players=raw[s+1][1]
        na={pid:p['adp'].get(c.adp_key,999) for pid,p in nxt_players.items()}
        order=sorted([pid for pid in na if na[pid]<999],key=lambda x:na[x])
        nrank={pid:k+1 for k,pid in enumerate(order)}
        c.next_rank=np.array([nrank.get(pid,999) for pid in c.ids],float)
        es=np.zeros(len(c.ids))
        for i,pid in enumerate(c.ids):
            if c.pos[i] not in ('QB','RB','WR','TE') or not c.has_adp[i]: continue
            rk=c.yrs[i]==0; a=age.get((s,pid),26)
            g='rookie' if rk else ('young' if a<=24.5 else 'vet')
            es[i]=tab.get((band(math.ceil(c.adp[i]/12)),g),0)*14/16
        for lam in LAMS:
            c.values[f'keep{int(lam*100)}']=c.values['mktadj']+lam*es
    G['ctx']=ctxs; G['raw']=raw
    return raw,ctxs
def surplus(ctx,roster_picks):
    best=0
    for i,rnd in roster_picks:
        nr=ctx.next_rank[i]
        if nr>=999: continue
        best=max(best,Vf(nr)-Vf((rnd-1)*12+6.5))
    return best*14/16
STR=['adp','mktadj:need']+[f'keep{int(l*100)}:need' for l in LAMS]
def work(args):
    li,d=args
    ctx=G['ctx'][R.ctx_key(d)]; slots=slots_of(d['roster_positions'])
    rids=sorted(set(d['r']))
    if len(rids)!=12: return None
    rng=random.Random(li); out=[]
    for r in rng.sample(rids,2):
        rec={'season':d['season']}
        for s in STR:
            bot=G.setdefault(('bot',R.ctx_key(d),s,tuple(slots)),Bot(ctx,s,slots,12,sd=G['sd']))
            ro=R.replay(d,ctx,slots,r,bot)
            kept={ctx.idx[d['p'][j]] for j in range(len(d['p'])) if d['k'][j] and d['p'][j] in ctx.idx}
            picks=[(i,k+1) for k,i in enumerate([x for x in ro[r] if x not in kept])]
            rec[s]=season_score(ctx,ro[r],slots); rec[s+'#k']=surplus(ctx,picks)
        out.append(rec)
    return out
if __name__=='__main__':
    raw,ctxs=setup()
    G['sd']=(12.0,0.07)
    R.G.update(G)
    alld=[d for s in SEASONS for d in raw[s][0] if d['teams']==12]
    print(len(alld),'12-team drafts',file=sys.stderr)
    rows_=[]
    with Pool(4) as pool:
        for r in pool.imap_unordered(work,list(enumerate(alld)),chunksize=8):
            if r: rows_.extend(r)
    df=pd.DataFrame(rows_); df.to_pickle('/tmp/sd/keeprep.pkl')
    for s in STR[1:]:
        d1=df[s]-df['adp']; dk=df[s+'#k']-df['adp#k']; tot=d1+dk
        bys=df.assign(t=tot,a=d1,k=dk).groupby('season')[['a','k','t']].mean().round(1)
        print(f"{s:14s} season {d1.mean():+.1f}  keeper {dk.mean():+.1f}  total {tot.mean():+.1f}   by season total {bys.t.to_dict()}  keeper {bys.k.to_dict()}")
