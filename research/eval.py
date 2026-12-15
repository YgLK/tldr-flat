import json,re,html,sys,os,urllib.request,concurrent.futures as cf
KEY=open(sys.argv[1]).read().strip(); MODELS=sys.argv[2].split(',')
ads=json.load(open('data/ads.json'))
# fixed monthly total (excl. usage-metered utilities); admin kind; set = acceptable values
LABELS={4:({3440},'none'),15:({2300},'none'),24:({3950},'stated'),27:({4100},'stated'),33:({1600},'none'),
 34:({2099,2100},'none'),36:({2500},'none'),40:({2635,3000,3035},'any'),41:({2500},'any'),46:({3750},'stated'),
 47:({1499,1500},'none'),49:({2300},'none'),0:({2880,3080},'stated'),6:({1660},'stated'),11:({1999,2199},'stated'),
 17:({3278,3333},'stated'),22:({2070},'stated'),29:({4130},'stated'),37:({3200},'stated'),44:({3500},'stated')}
def clean(d): return re.sub(r'\s+',' ',re.sub('<[^>]+>',' ',html.unescape(d or ''))).strip()
def norm(s): return re.sub(r'\s+',' ',s).strip().lower()
PROMPT='''You extract monthly rental costs from a Polish OLX flat listing. Return ONLY JSON:
{"base_rent":{"pln":number,"quote":str},
 "admin":{"kind":"stated"|"none"|"unknown","pln":number|null,"quote":str|null},
 "fixed_extras":[{"label":str,"pln":number,"quote":str,"mandatory":bool}],
 "metered":[{"label":str,"estimate_pln":number|null,"quote":str}]}
Rules:
- "quote" must be copied VERBATIM from the listing text (or be exactly "FIELD" when the value comes only from the structured czynsz field).
- base_rent = odstępne / czynsz najmu / cena najmu (what goes to the owner).
- admin = czynsz administracyjny / opłaty administracyjne / czynsz do spółdzielni, or a fixed combined "czynsz + media" amount. kind "none" ONLY if the text says there is none or it is included (bezczynszowe, w cenie, wliczony, brak czynszu). If nothing is said and the field is missing/0/1, use "unknown".
- The structured field "czynsz (dodatkowo)" is often wrong: 0/1 zł usually means a placeholder. Trust the description over the field.
- fixed_extras = other recurring fixed monthly payments: ryczałt, zaliczka na media, fixed heating, internet, required parking. mandatory=false if described as optional (opcjonalnie, możliwość).
- metered = costs paid by usage (prąd/woda wg zużycia, wg liczników), with estimate if given.
- Exclude one-time costs (kaucja, prowizja). Do NOT add anything up.'''
def ask(model,a):
    p={x['key']:x['normalizedValue'] for x in a['params']}
    user=f"TITLE: {a['title']}\nPRICE: {a['price']['regularPrice']['value']} zł\nFIELD czynsz (dodatkowo): {p.get('rent')}\nDESCRIPTION:\n{clean(a['description'])}"
    body=json.dumps({"model":model,"messages":[{"role":"system","content":PROMPT},{"role":"user","content":user}],"temperature":0,"response_format":{"type":"json_object"}}).encode()
    r=urllib.request.Request("https://openrouter.ai/api/v1/chat/completions",body,{"Authorization":"Bearer "+KEY,"Content-Type":"application/json"})
    j=json.load(urllib.request.urlopen(r,timeout=120))
    txt=j['choices'][0]['message']['content']; txt=re.sub(r'^```(json)?|```$','',txt.strip()).strip()
    return json.loads(txt), j.get('usage',{})
def total(x,src):
    bad=[]
    def ok(q):
        if q is None or q=='FIELD': return True
        if norm(q) in src: return True
        bad.append(q); return False
    t=x['base_rent']['pln']; ok(x['base_rent']['quote'])
    ad=x['admin']
    if ad['kind']=='stated' and ad.get('pln') and ok(ad.get('quote')): t+=ad['pln']
    for e in x.get('fixed_extras',[]):
        if e.get('mandatory') and isinstance(e.get('pln'),(int,float)) and ok(e.get('quote')): t+=e['pln']
    return round(t), ad['kind'], bad
res={}
for m in MODELS:
    def run(i):
        a=ads[i]
        try: x,u=ask(m,a)
        except Exception as e: return i,None,str(e)[:80],{}
        src=norm(f"{a['title']} PRICE: {a['price']['regularPrice']['value']} zł {clean(a['description'])}")
        
        try: return i,total(x,src),x,u
        except Exception as e: return i,None,'parse:'+str(e)[:60],u
    with cf.ThreadPoolExecutor(8) as ex: out=list(ex.map(run,LABELS))
    res[m]=out
    ok=kok=0;tok=0;lines=[]
    for i,t,x,u in out:
        acc,kind=LABELS[i]; tok+=u.get('prompt_tokens',0)+u.get('completion_tokens',0)
        if t is None: lines.append(f'  [{i}] ERROR {x}'); continue
        good=t[0] in acc; kgood=kind=='any' or t[1]==kind; ok+=good; kok+=kgood
        if not good or not kgood or t[2]: lines.append(f'  [{i}] got {t[0]} {t[1]} want {sorted(acc)} {kind} badquotes={t[2][:2]}')
    print(f'== {m}: total correct {ok}/20, admin-kind correct {kok}/20, tokens {tok}'); print('\n'.join(lines))
# naive baseline
nb=0
for i,(acc,_) in LABELS.items():
    a=ads[i];p={x['key']:x['normalizedValue'] for x in a['params']};r=float(p.get('rent') or 0)
    nb+= (a['price']['regularPrice']['value']+(r if r>1 else 0)) in acc
print(f'== naive price+field: {nb}/20')
json.dump({m:[(i,t,x) for i,t,x,u in o] for m,o in res.items()},open('data/eval_out.json','w'),ensure_ascii=False,indent=1)
