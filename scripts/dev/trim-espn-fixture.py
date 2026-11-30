import json,sys
def team(t): return {k:t.get(k) for k in ('id','abbreviation','displayName','shortDisplayName','location','nickname') if k in t}
def comp(x):
  o={'homeAway':x.get('homeAway'),'winner':x.get('winner'),'team':team(x.get('team',{}))}
  if 'score' in x: o['score']=x['score']
  if 'curatedRank' in x: o['curatedRank']=x['curatedRank']
  return o
def ev(e):
  c=e['competitions'][0]
  return {'id':e['id'],'date':e['date'],'name':e.get('name'),'shortName':e.get('shortName'),'season':e.get('season'),'seasonType':e.get('seasonType'),'week':e.get('week'),'timeValid':e.get('timeValid'),'league':e.get('league') and {k:e['league'].get(k) for k in ('id','name','abbreviation','shortName','midsizeName','slug')},
    'competitions':[{'date':c.get('date'),'timeValid':c.get('timeValid'),'neutralSite':c.get('neutralSite'),'type':c.get('type'),'notes':c.get('notes',[]),'status':{'type':c['status']['type']},'venue':{'fullName':(c.get('venue') or {}).get('fullName')},
    'broadcasts':[{'media':{'shortName':b.get('media',{}).get('shortName')}} for b in c.get('broadcasts',[])],'competitors':[comp(x) for x in c['competitors']]}]}
d=json.load(open(sys.argv[1]))
out={'team':team(d.get('team',{})),'season':d.get('season'),'requestedSeason':d.get('requestedSeason'),'byeWeek':d.get('byeWeek'),'events':[ev(e) for e in d.get('events',[])]}
json.dump(out,open(sys.argv[2],'w'),indent=1)
