import json,re,sys
s=open(sys.argv[1]).read()
m=re.search(r'window\.__PRERENDERED_STATE__\s*=\s*("(?:\\.|[^"\\])*")',s)
st=json.loads(json.loads(m.group(1)))
ads=st['listing']['listing']['ads']
json.dump(ads,open(sys.argv[2],'w'),ensure_ascii=False)
print(len(ads)); a=ads[0]; print(list(a.keys()))
print(json.dumps({k:a.get(k) for k in ['title','price','params','location','map','isBusiness','url']},ensure_ascii=False)[:2500])
