"""Refresh the bundled programme IDs using public broadcaster directories only."""
import json, re, html, urllib.request, concurrent.futures
from pathlib import Path
from functools import lru_cache

@lru_cache(None)
def read(url):
    for attempt in range(2):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=15) as r:
                return r.read().decode('utf-8-sig')
        except OSError:
            if attempt: raise

def sbs():
    rows=[]
    for offset in range(0,5000,100):
        data=json.loads(read(f'https://apis.sbs.co.kr/main-api/section/tv?sort=new&offset={offset}&limit=100'))
        if not data:break
        batch=[(x['title'],x['smr_pgm_id']) for x in data if x.get('title') and x.get('smr_pgm_id')]
        if not set(batch).difference(rows):break
        rows.extend(batch)
        if len(data)<100:break
    return rows

def mbc():
    rows=[]
    for state,order in [(2,'StartTime%20asc'),(3,'EndDate%20desc')]:
        for page in range(1,15):
            data=json.loads(read(f'https://m.imbc.com/program/RetrieveTVProgramList?subCategoryID=0&curPage={page}&pageSize=500&order={order}&broadState={state}&standardYear=0&day='))
            rows.extend((x['Title'],str(x['BroadcastId'])) for x in data['List'] if x.get('Title') and x.get('BroadcastId'))
            if page*500>=int(data['TotalCount']) or not data['List']:break
    return rows

def kbs():
    rows=[]
    for section in ('03','04','05'):
        data=json.loads(read(f'https://pprogramapi.kbs.co.kr/api/v1/external/program?page=1&page_size=100&section_code={section}&sort_option=program_title%20asc&end_yn=N&program_ch_code='))
        rows.extend((x['title'],x['program_code']) for x in data['data'] if x.get('title') and str(x.get('program_code')).startswith('T'))
    return rows

def mbn():
    rows=[]
    for category in (59,60,58):
        for page in range(15):
            data=read(f'https://m.mbn.co.kr/tv/program_name_ajax.mbn?cls_cd={category}&year=0&spell=0&isEnd=false&page={page}')
            batch=re.findall(r'href="//m.mbn.co.kr/tv/(\d+)"[^>]*>(?:(?!</li>).)*?class="conts">([^<]+)',data,re.S)
            if not batch or not set(batch).difference(rows):break
            rows.extend(batch)
            if len(batch)<6:break
    result=[]
    for seq,title in dict(rows).items():
        page=read('https://m.mbn.co.kr/tv/'+seq)
        menu=re.search(r'/tv_sub/'+seq+r'/(\d+)"[^>]*>\s*다시보기\s*</a>',page)
        if menu:result.append((title,seq+'/'+menu[1]))
    return result

if __name__=='__main__':
    catalog={}
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        jobs={pool.submit(fn):fn.__name__ for fn in (mbc,kbs,sbs,mbn)}
        for job in concurrent.futures.as_completed(jobs):
            name=jobs[job]
            rows=sorted(set((html.unescape(title).strip(),code) for title,code in job.result()))
            print(name,len(rows),flush=True)
            if not rows:raise ValueError(name)
            catalog[name]=rows
    Path(__file__).with_name('broadcast-catalog.json').write_text(json.dumps(catalog,ensure_ascii=False,sort_keys=True),encoding='utf8')
