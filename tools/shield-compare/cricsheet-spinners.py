import json,sys
SPIN={'CJ Rocchiccioli','MJ Swepson','BAD Manenti','T Murphy','NM Lyon','MP Kuhnemann','T Sangha','L Pope','M Labuschagne','NA McSweeney','JM Holland','MW Short','A Zampa','AC Agar','MT Renshaw','N Radhakrishnan','Nikhil Chaudhary','JJS Sangha','C Connolly','TD Andrews','DJM Short','TM Head','NJ Maddinson','SPD Smith','O Davies','JR Doran'}
for l in open(sys.argv[1]):
  r=json.loads(l); b={}
  for n,v in r['bowl'].items():
    e=b.setdefault('spin' if n in SPIN else 'pace',{'b':0,'r':0,'w':0})
    for k in 'brw': e[k]+=v[k]
  r['bowl']=b; print(json.dumps(r))
