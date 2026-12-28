import sys; sys.path.insert(0,'/tmp/sd/scripts')
from common import *
pd.set_option('display.width',250)
ps=pd.read_pickle('/tmp/sd/psv.pkl'); rows=pd.read_pickle('/tmp/sd/rows.pkl')
CAP=250
ps['fin']=ps.finish.clip(upper=CAP); ps['ar']=ps.adp_rank.clip(upper=CAP)
ps['gain']=ps.ar-ps.fin
ps['pos_gain']=ps.pos_adp-ps.pos_finish
f=rows[['season','sleeper_id','age','rookie','draft_pick','g1','g2','g3','same1','coach_change','depth_rank','vac_targets','vac_carries','ppg1','years_exp','team']].copy()
f['sleeper_id']=pd.to_numeric(f.sleeper_id,errors='coerce').astype('Int64').astype(str)
f=f.drop_duplicates(['season','sleeper_id'])
ps=ps.merge(f,on=['season','sleeper_id'],how='left')
ps['ppg']=ps.pts/ps.games.replace(0,np.nan)
ps.to_pickle('/tmp/sd/psf.pkl')
jp=jando_picks().merge(ps,on=['season','sleeper_id'],how='left')
jp['reach']=jp.adp-jp.pick   # + = taken earlier than ADP
jp.to_pickle('/tmp/sd/jpf.pkl')
def tag(d):
    d=d.copy()
    d['grp']=np.where(d.gain>=12,'steal',np.where(d.gain<=-12,'bust','in line'))
    d['hurt']=d.games<=11
    d['rd']=pd.cut(d.ar,[0,36,84,144,999],labels=['1-3','4-7','8-12','13+'])
    d['missed_last']=(d.rookie==0)&(d.g1<10)
    d['new_team']=(d.rookie==0)&(d.same1==0)&(d.g1>0)
    d['age30']=np.where(d.position=='RB',d.age>=27.5,d.age>=29.5)
    return d
def summary(d,label):
    d=tag(d[d.position.isin(['QB','RB','WR','TE'])])
    print(f'\n===== {label}  n={len(d)}')
    print(pd.crosstab(d.grp,d.position,margins=True))
    print(pd.crosstab(d.grp,d.rd,margins=True))
    for c in ['hurt','rookie','missed_last','new_team','coach_change','age30']:
        print(c, d.groupby('grp')[c].mean().round(2).to_dict())
    print('age', d.groupby('grp').age.mean().round(1).to_dict())
    if 'reach' in d: print('reach (picks taken before ADP)', d.groupby('grp').reach.median().round(1).to_dict(), 'keepers',d.groupby('grp').keeper.sum().to_dict())
    print('pos-rank version:', pd.crosstab(np.where(d.pos_gain>=12,'steal',np.where(d.pos_gain<=-12,'bust','in line')),d.grp))
    return d
d26=summary(jp[jp.season==2026],'JandO 2026 board')
summary(jp[jp.season<2026],'JandO 2022-25 boards')
mk=ps[(ps.adp_rank<=192)]
summary(mk,'All players ADP top 192, 2020-26')
c=['pick','name','position','adp','ar','fin','gain','pos_adp','pos_finish','pts','games','age','rookie','g1','g2','g3','same1']
print(d26[d26.grp=='steal'].sort_values('gain',ascending=False)[c].to_string())
print(d26[d26.grp=='bust'].sort_values('gain')[c].to_string())
