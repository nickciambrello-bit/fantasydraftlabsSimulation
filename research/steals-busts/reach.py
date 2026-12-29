import sys; sys.path.insert(0,'/tmp/sd/scripts')
from common import *
pd.set_option('display.width',250)
p=pd.read_pickle('/tmp/sd/pr.pkl')
jp=jando_picks().merge(p[['season','sleeper_id','resid','market','adp','adp_rank','position','hurt','name','pts']],on=['season','sleeper_id'],how='inner')
jp=jp[~jp.keeper]
jp['reach']=jp.adp_rank-jp.pick
jp['b']=pd.cut(jp.reach,[-999,-15,-5,5,15,999],labels=['fell 15+','fell 5-15','near ADP','reach 5-15','reach 15+'])
print(jp.groupby(['b','season']).resid.mean().unstack().round(1).assign(n=jp.groupby('b').size()))
# market-wide: by draft-day ADP agreement? skip
# undrafted in JandO but finished top: waiver wins
ps=pd.read_pickle('/tmp/sd/psf.pkl')
al=jando_picks()
for s in [2026]:
    q=ps[(ps.season==s)&ps.position.isin(['QB','RB','WR','TE'])&~ps.sleeper_id.isin(al[al.season==s].sleeper_id)]
    print(q.nsmallest(15,'finish')[['name','position','adp','finish','pts','games','rookie']].to_string())
