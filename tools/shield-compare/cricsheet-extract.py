import json,glob,sys,collections
seasons=set(sys.argv[2].split(','))
rows=[]; bowlers=collections.Counter()
for f in sorted(glob.glob(sys.argv[1]+'/*.json')):
  d=json.load(open(f)); i=d['info']
  if str(i.get('season')) not in seasons: continue
  draw=i.get('outcome',{}).get('result')=='draw'
  c=collections.Counter(); inns=[]; bowl={}
  for inn in d['innings']:
    if inn.get('super_over'): continue
    order=[]; card={}; runs=0; wk=0; balls=0
    for ov in inn.get('overs',[]):
      for b in ov['deliveries']:
        for nm in (b['batter'],b['non_striker']):
          if nm not in card: order.append(nm); card[nm]={'runs':0,'balls':0,'out':False}
        ex=b.get('extras',{}); r=b['runs']
        legal='wides' not in ex and 'noballs' not in ex
        runs+=r['total']; bw=bowl.setdefault(b['bowler'],{'b':0,'r':0,'w':0})
        bw['r']+=r['total']-ex.get('byes',0)-ex.get('legbyes',0)
        if legal: balls+=1; c['legal']+=1; bw['b']+=1
        if 'wides' not in ex: card[b['batter']]['balls']+=1
        card[b['batter']]['runs']+=r['batter']
        c['wides']+=ex.get('wides',0)>0; c['nb']+=ex.get('noballs',0)>0; c['byes']+=ex.get('byes',0); c['lb']+=ex.get('legbyes',0); c['extras']+=r['extras']
        if legal and r['total']==0: c['dots']+=1
        rb=r['batter']; nb=r.get('non_boundary')
        if rb==4 and not nb: c['r4']+=1
        elif rb==6: c['r6']+=1
        elif rb in (1,2,3): c['r%d'%rb]+=1
        elif rb==5: c['r5']+=1
        for w in b.get('wickets',[]):
          if w['kind'] in ('retired hurt','retired not out'): continue
          wk+=1; c['wk']+=1
          if w['player_out'] in card: card[w['player_out']]['out']=True
          if w['kind'] not in ('run out','obstructing the field','retired out'): bw['w']+=1
    cards=[{'pos':p,'runs':card[n]['runs'],'balls':card[n]['balls'],'out':card[n]['out'],'batted':True} for p,n in enumerate(order)]
    inns.append({'runs':runs,'wickets':wk,'balls':balls,'declared':bool(inn.get('declared')),'cards':cards})
  for k,v in bowl.items(): bowlers[k]+=v['b']
  rows.append({'draw':draw,'inns':inns,'c':dict(c),'bowl':bowl})
for r in rows: print(json.dumps(r))
json.dump(bowlers.most_common(),open('bowlers.json','w'))
