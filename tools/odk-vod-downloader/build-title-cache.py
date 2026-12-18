from pathlib import Path
import concurrent.futures,urllib.request,urllib.parse,re,html,json,time,math
root=Path(__file__).resolve().parent

def mbn(page):
    data=urllib.parse.urlencode(dict(c='review',seq='592',menu_seq_no='3166',menu_cls_cd='10',pnum=page,page=page,bcastDay='',order='Y')).encode()
    req=urllib.request.Request('https://m.mbn.co.kr/tv/program_ajax_v2.1.mbn',data=data,headers={'Content-Type':'application/x-www-form-urlencoded'})
    with urllib.request.urlopen(req,timeout=25) as r:s=r.read().decode('utf-8')
    clean=lambda x:html.unescape(re.sub('<[^>]+>',' ',x)).strip()
    rows=[]
    for li in re.findall(r'<li\b[^>]*>(.*?)</li>',s,re.S):
        title=re.search(r'class="tlt"[^>]*>(.*?)</span>',li,re.S)
        name=re.search(r'class="pg_review_name"[^>]*>(.*?)</span>',li,re.S)
        date=re.search(r'pg_review_air_date.*?(\d{4})\.\s*(\d{2})\.\s*(\d{2})',li,re.S)
        num=re.search(r'(\d+)\s*회',clean(name[1])) if name else None
        href=re.search(r'href="([^"]+)',li)
        if title and num and date:rows.append(dict(number=int(num[1]),title=clean(title[1]),date='-'.join(date.groups()),source=urllib.parse.urljoin('https://m.mbn.co.kr',href[1])))
    return rows

rows=[]
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    for i,part in enumerate(pool.map(mbn,range(1,38)),1):
        rows.extend(part)
        if i%10==0:print('MBN pages',i,flush=True)
cache={'mbn-natural':dict(updatedAt=int(time.time()*1000),records=rows)}
# Public latest-season SBS metadata already verified separately.
source=root.parents[1]/'exports/sbs-thetail-titles.json'
r=json.loads(source.read_text(encoding='utf-8'))
records=[dict(number=e['content']['contentnumber'],title=e['content']['contenttitle'],date=e['broaddate'][:10],source='https://programs.sbs.co.kr/sns/sharemedia/'+str(e['mediaid'])) for e in r.get('list',[]) if e.get('content',{}).get('contenttitle')]
cache['sbs-tail']=dict(updatedAt=int(time.time()*1000),records=records)
(root/'official-titles.json').write_text(json.dumps(cache,ensure_ascii=False),encoding='utf-8')
print('MBN titles',len(rows),'SBS titles',len(records),flush=True)
