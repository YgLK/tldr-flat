import json,re,sys,html
ads=json.load(open(sys.argv[1]))
fee=re.compile(r'(media|prąd|gaz|ogrzewanie|zaliczk|opłat|licznik|internet|śmieci|woda|garaż|parking|miejsce postojowe)',re.I)
money=re.compile(r'(\d[\d\s.]{1,6})\s*(zł|pln|zl)',re.I)
rows=[];c={'rent_missing':0,'rent_le_1':0,'desc_mentions_fees':0,'desc_czynsz_num_differs':0}
lens=[]
for a in ads:
    p={x['key']:x['normalizedValue'] for x in a['params']}
    price=a['price']['regularPrice']['value'] if a['price'].get('regularPrice') else None
    rent=p.get('rent'); d=re.sub('<[^>]+>',' ',html.unescape(a['description'] or ''))
    lens.append(len(d))
    if rent is None: c['rent_missing']+=1
    elif float(rent)<=1: c['rent_le_1']+=1
    if fee.search(d): c['desc_mentions_fees']+=1
    cz=[m for m in re.finditer(r'czynsz[^.\n]{0,60}?(\d[\d\s]{2,5})\s*(zł|pln|zl)',d,re.I)]
    nums={int(re.sub(r'\D','',m.group(1))) for m in cz}
    if rent and nums and int(float(rent)) not in nums: c['desc_czynsz_num_differs']+=1; rows.append((a['title'][:50],price,rent,sorted(nums)))
print('n=',len(ads),c); print('desc len min/median/max',min(lens),sorted(lens)[len(lens)//2],max(lens))
print('exact coords shown:',sum(a['map'].get('show_detailed') for a in ads))
for r in rows[:10]: print(r)
