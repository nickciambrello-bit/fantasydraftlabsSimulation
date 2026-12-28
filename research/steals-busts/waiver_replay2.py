"""Replay real 12-team drafts, then play the season WITH waivers for all 12 teams (same simple rule for everyone,
no hindsight: adds go by the last 3 weeks' points). Grades the seat on weeks 1-14 best lineups, with and without waivers."""
import sys, json, random
sys.path.insert(0,'/home/user/fantasydraftlabssimulation/research/many-leagues')
import numpy as np, pandas as pd
import replay as R
import common as C
from common import Bot, season_score, slots_of, lineup_week, WEEKS
from collections import defaultdict
from multiprocessing import Pool
SEASONS=[int(x) for x in sys.argv[2].split(',')] if len(sys.argv)>2 else [2022,2023,2024,2025,2026]
CAPS={'qb1':{'QB':1},'te1':{'TE':1},'qb1te1':{'QB':1,'TE':1}}
class RBot(Bot):
    def allowed(self,i,have,rnd,rounds_left,need_kd):
        if not super().allowed(i,have,rnd,rounds_left,need_kd): return False
        cap=CAPS.get(self.rule or '',{})
        p=self.ctx.pos[i]
        if self.rule=='late_young' and rnd>=10 and self.ctx.yrs[i]>1: return False
        if self.rule=='late_rb' and rnd>=10 and p!='RB': return False
        return not (p in cap and have[p]>=cap[p])
STR=[('adp',None),('mktadj:need',None),('mktadj:need','late_young'),('mktadj:need','late_rb')]
G={}
ADDS=int(__import__('os').environ.get('ADDS','2')); MARGIN=float(__import__('os').environ.get('MARGIN','1'))
SKILL=None
def waivers(ctx,rosters,slots,seed,protect=48):
    """rosters: dict rid->list of idx. Returns per-team season score with waivers."""
    rng=random.Random(seed)
    skill=G['skill'][id(ctx)]
    wk=ctx.wk
    owned=set(i for r in rosters.values() for i in r)
    ros={r:list(v) for r,v in rosters.items()}
    score=defaultdict(float)
    rids=list(ros)
    for w in range(WEEKS):
        for r in rids:
            ids=ros[r]; score[r]+=lineup_week(list(wk[ids,w]),[ctx.pos[i] for i in ids],slots)
        if w==WEEKS-1: break
        lo=max(0,w-2); trail=wk[:,lo:w+1].mean(1); played=(wk[:,lo:w+1]!=0).sum(1)
        todate=wk[:,:w+1].mean(1)
        fa=[i for i in G['pool'][id(ctx)] if i not in owned and played[i]>=2]
        fa.sort(key=lambda i:-trail[i])
        rng.shuffle(rids)
        for r in rids*ADDS:
            if not fa: break
            cand=fa[0]
            ids=ros[r]
            cnt=defaultdict(int)
            for i in ids: cnt[ctx.pos[i]]+=1
            drops=[i for i in ids if skill[i] and ctx.adp[i]>protect and not (cnt[ctx.pos[i]]<=1 and ctx.pos[i] in ('QB','TE'))]
            if not drops: continue
            d=min(drops,key=lambda i:todate[i])
            if trail[cand]>todate[d]+MARGIN:
                ids.remove(d); ids.append(cand); owned.discard(d); owned.add(cand); fa.pop(0)
    return score
def work(args):
    li,d=args
    ctx=G['ctx'][R.ctx_key(d)]; slots=slots_of(d['roster_positions'])
    rids=sorted(set(d['r']))
    if len(rids)!=12 or d['teams']!=12: return None
    rng=random.Random(li); out=[]
    for r in rng.sample(rids,2):
        rec={'season':d['season']}
        for s,rule in STR:
            name=s+('|'+rule if rule else '')
            bot=G.setdefault(('bot',R.ctx_key(d),name,tuple(slots)),RBot(ctx,s,slots,12,sd=G['sd'],rule=rule))
            ro=R.replay(d,ctx,slots,r,bot)
            rec[name]=season_score(ctx,ro[r],slots)
            rec[name+'#w']=waivers(ctx,ro,slots,li)[r]
        out.append(rec)
    return out
if __name__=='__main__':
    raw,ctxs=R.build_contexts(sys.argv[1],SEASONS,None,json.load(open('/tmp/sd/attrs-half.json')))
    G['ctx']=ctxs; G['sd']=(12.0,0.07); G['skill']={}; G['pool']={}
    for c in ctxs.values():
        sk=np.array([p in ('QB','RB','WR','TE') for p in c.pos]); G['skill'][id(c)]=sk
        G['pool'][id(c)]=[i for i in range(len(c.ids)) if sk[i] and c.actual[i]>0]
    R.G.update(G)
    alld=[d for s in SEASONS for d in raw[s][0] if d['teams']==12]
    if len(sys.argv)>3: alld=alld[:int(sys.argv[3])]
    print(len(alld),'drafts',file=sys.stderr)
    rows=[]
    with Pool(4) as pool:
        for k,r in enumerate(pool.imap_unordered(work,list(enumerate(alld)),chunksize=4)):
            if r: rows.extend(r)
    df=pd.DataFrame(rows); df.to_pickle('/tmp/sd/waivrep2.pkl')
    names=[s+('|'+r if r else '') for s,r in STR]
    print('mean season pts: adp no-waivers %.0f, with waivers %.0f'%(df['adp'].mean(),df['adp#w'].mean()))
    for n in names[1:]:
        a=(df[n]-df['adp']).groupby(df.season).mean(); b=(df[n+'#w']-df['adp#w']).groupby(df.season).mean()
        print(f"{n:22s} no waivers {a.mean():+6.1f} {a.round(0).to_dict()}   WITH waivers {b.mean():+6.1f} {b.round(0).to_dict()}")
