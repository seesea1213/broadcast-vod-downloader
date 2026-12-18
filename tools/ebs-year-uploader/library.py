"""Read only the EBS downloader's finished MP4 records and public programme pages."""
import hashlib
import html
from html.parser import HTMLParser
import io
import json
import os
from pathlib import Path
import re
import tempfile
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

STATE = Path(os.environ['LOCALAPPDATA']) / 'EBS Year Uploader'
SOURCE = Path(os.environ['APPDATA']) / 'EBS 다큐·기행 다운로더' / 'annual-v1.json'


class Problem(Exception):
    pass


def read(path, default=None):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding='utf-8-sig'))
    except (OSError, ValueError):
        raise Problem('저장된 기록을 읽지 못했습니다. 잠시 후 다시 시도하세요.') from None


def write(path, data):
    path.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.NamedTemporaryFile('wb', dir=path.parent, delete=False) as tmp:
        tmp.write(data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode())
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def signature(data):
    return digest(json.dumps(data, sort_keys=True, ensure_ascii=False).encode())


def catalogue(snapshot=None):
    data = read(SOURCE, {}) if snapshot is None else snapshot
    completed = data.get('completed', {})
    jobs = {**data.get('history', {}), **{j['id']: j for j in data.get('jobs', [])}}
    groups = {}
    published = {}
    for uid,e in jobs.items():
        if not re.fullmatch(r'\d{1,24}', uid):
            continue
        saved = e.get('final') if e.get('status') == '완료' and completed.get(uid)==e.get('final') else None
        path = Path(saved) if saved else None
        pid = e.get('programId') or e.get('parentCode')
        title = e.get('programTitle')
        date = e.get('date', '')
        if not pid or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}',str(pid)):
            continue
        if not title or not pid or not re.fullmatch(r'\d{4}-\d\d-\d\d',date):
            continue
        year = date[:4]
        key = str(pid) + '-' + year
        g = groups.setdefault(key, dict(key=key, program=title, programId=str(pid), year=year, files=[], pending=0, skipped=0, missing=0))
        if key not in published:
            record = read(STATE/'registrations'/signature(key)/'record.json', {})
            published[key] = set(record.get('episodeIds', [])) if record.get('state')=='done' and record.get('postId') and record.get('archiveId') else set()
        if uid in published[key]:
            continue
        if e.get('status') != '완료':
            if e.get('status') == '건너뜀':
                g['skipped'] += 1
            else:
                g['pending'] += 1
            continue
        try:
            if (not path or not path.is_absolute() or path.suffix.lower() != '.mp4' or path.parent.name != year
                    or not path.name.startswith(date+' ') or not path.is_file() or path.is_symlink() or path.name.startswith('.') or path.stat().st_size <= 0):
                g['missing'] += 1
                continue
            stat = path.stat()
            g['files'].append(dict(id=uid, name=path.name, path=str(path), size=stat.st_size,
                                   modified=str(stat.st_mtime_ns), date=date))
        except OSError:
            g['missing'] += 1
    for g in groups.values():
        g['files'].sort(key=lambda f: (f['date'], f['name'], f['id']))
        g['bytes'] = sum(f['size'] for f in g['files'])
        g['defaultTitle'] = 'EBS {} {}년 모음'.format(g['program'], g['year'])
        g['stamp'] = signature(g['files'])
    return sorted(groups.values(), key=lambda g:(g['program'], g['year']))


def find_group(key):
    g = next((g for g in catalogue() if g['key']==key), None)
    if not g:
        raise Problem('다운로더의 기록이 바뀌었습니다. 목록을 새로고침하세요.')
    return g


class Metadata(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = {}

    def handle_starttag(self, tag, attrs):
        if tag == 'meta':
            d = dict(attrs)
            if d.get('content'):
                self.tags[d.get('property') or d.get('name')] = d['content']


ROOT = Path(__file__).resolve().parent
CATALOG = ROOT/'catalog.json' if (ROOT/'catalog.json').is_file() else ROOT.parent/'ebs-vod-downloader'/'catalog.json'
SITES = {'worldtrip.ebs.co.kr','docuprime.ebs.co.kr','jisike.ebs.co.kr','home.ebs.co.kr','www.ebs.co.kr'}


def trusted(url):
    u = urlsplit(url)
    return (u.scheme=='https' and u.hostname in SITES | {'static.ebs.co.kr','image.ebs.co.kr','images.ebs.co.kr'}
            and u.username is None and u.password is None and u.port in (None,443))


class EbsRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not trusted(newurl):
            raise Problem('EBS 외부로 연결되는 주소는 사용할 수 없습니다.')
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def fetch(url):
    if not trusted(url):
        raise Problem('EBS 공식 주소를 확인하지 못했습니다.')
    with build_opener(EbsRedirect).open(Request(url, headers={'User-Agent':'Mozilla/5.0'}),timeout=14) as r:
        raw = r.read(10*1024*1024 + 1)
    if not raw or len(raw)>10*1024*1024:
        raise Problem('공식 자료의 용량을 확인하세요.')
    return raw


def clean(text):
    return ' '.join(html.unescape(re.sub('<[^>]+>', ' ', text)).split())


def trip_card(page, step):
    # The site's global og:image and og:description are the same for all travel shows.
    page=re.sub(r'<!--.*?-->', '', page, flags=re.S)
    for box in re.split(r'<div\s+class="programe_box"[^>]*>',page)[1:]:
        link=re.search(r'<a\s+href="([^"]+)"',box)
        if not link or parse_qs(urlsplit(html.unescape(link[1])).query).get('stepId')!=[step]:
            continue
        image=re.search(r'<img\b[^>]*\bsrc="([^"]+)"',box)
        desc=re.search(r'<dd\b[^>]*>(.*?)</dd>',box,re.S)
        if image and desc:
            src=html.unescape(image[1])
            if src.startswith('/webfile/bhp/'):
                src='https://static.ebs.co.kr/images/'+src[len('/webfile/'):]
            return src,clean(desc[1])
    return '', ''


def program_details(g, home=''):
    p=next((x for x in read(CATALOG,[]) if x['id']==g['programId']),None)
    if not p or p['title']!=g['program']:
        raise Problem('EBS 프로그램 목록과 저장 기록을 확인하세요. 내 이미지 선택도 가능합니다.')
    default={'jisike':'https://jisike.ebs.co.kr/jisike/main',
             'doc-40049722':'https://home.ebs.co.kr/pdlog/main'}
    home=home.strip() or default.get(p['id'],p['url'])
    if not trusted(home) or urlsplit(home).hostname not in SITES:
        raise Problem('EBS 공식 프로그램 주소를 확인하세요.')
    page=fetch(home).decode('utf-8-sig')
    if p['kind']=='trip' and urlsplit(home).hostname=='worldtrip.ebs.co.kr':
        image,body=trip_card(page,p['step'])
    else:
        metadata=Metadata()
        metadata.feed(page.split('</head>',1)[0])
        tags=metadata.tags
        normal=lambda title: re.sub(r'\s+','',title).casefold().replace('ⓔ','e')
        title=normal(tags.get('og:title',''))
        expected=normal(p['title'])
        if title not in (expected,'ebs'+expected) and not title.startswith((expected+'(','ebs'+expected+'(')):
            raise Problem('프로그램 전용 정보가 없습니다. 공식 주소를 지정하거나 내 이미지와 소개를 입력하세요.')
        image=tags.get('og:image','')
        body=clean(tags.get('og:description') or tags.get('description',''))
    image=urljoin(home,image).replace('http://','https://',1)
    if image==home or not trusted(image) or 'ebsdefault.' in image.lower():
        raise Problem('공식 이미지와 소개를 찾지 못했습니다. 내 이미지 선택과 소개 입력을 이용하세요.')
    return dict(home=home,body=body,image=image,program=p['title'])


def cache_path(g):
    return STATE/'programs'/signature(g['programId'])


def load_meta(g,refresh=False,home=''):
    folder = cache_path(g)
    if not refresh and not home and (folder/'meta.json').is_file():
        d = read(folder/'meta.json')
        if re.fullmatch(r'[a-f0-9]{64}\.(jpg|png|gif|webp)', d.get('file','')) and (folder/d['file']).is_file():
            return d
    meta = program_details(g,home)
    return store_cover(g,meta,fetch(meta['image']))


def local_meta(g,selected):
    path=Path(selected)
    if not path.is_file() or path.stat().st_size>10*1024*1024:
        raise Problem('10MB 이하의 대표 이미지 한 장을 선택하세요.')
    previous=read(cache_path(g)/'meta.json',{})
    meta=dict(home='직접 선택한 이미지',body=previous.get('body',''),program=g['program'])
    return store_cover(g,meta,path.read_bytes())


def store_cover(g,meta,content):
    from PIL import Image
    folder=cache_path(g)
    with Image.open(io.BytesIO(content)) as im:
        ext = {'JPEG':'jpg','PNG':'png','WEBP':'webp','GIF':'gif'}.get(im.format)
        if not ext or im.width*im.height>32_000_000:
            raise Problem('지원하지 않는 대표 이미지입니다.')
        meta['width'],meta['height']=im.size
        im.verify()
    meta['sha']=digest(content)
    meta['file']=meta['sha']+'.'+ext
    write(folder/meta['file'],content)
    write(folder/'meta.json',meta)
    return meta


def cover(g,meta):
    if not re.fullmatch(r'[a-f0-9]{64}\.(jpg|png|gif|webp)',meta['file']):
        raise Problem('대표 이미지 정보를 다시 불러오세요.')
    path = cache_path(g)/meta['file']
    content = path.read_bytes()
    if digest(content)!=meta['sha']:
        raise Problem('대표 이미지가 변경됐습니다. 다시 불러오세요.')
    return path,content
