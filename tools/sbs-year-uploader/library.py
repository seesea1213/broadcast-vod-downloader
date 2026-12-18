"""Read only the SBS downloader's finished MP4 records and public programme pages."""
import hashlib
import html
from html.parser import HTMLParser
import io
import json
import os
from pathlib import Path
import re
import tempfile
from urllib.parse import urljoin, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

STATE = Path(os.environ['LOCALAPPDATA']) / 'SBS Year Uploader'
SOURCE = Path(os.environ['APPDATA']) / 'SBS 무료 회차 다운로더' / 'annual-v1.json'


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
        g = groups.setdefault(key, dict(key=key, program=title, programId=str(pid), slug=e.get('slug',''), year=year, files=[], pending=0, skipped=0, missing=0))
        if key not in published:
            record = read(STATE/'registrations'/signature(key)/'record.json', {})
            published[key] = set(record.get('episodeIds', [])) if record.get('state')=='done' else set()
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
                    or not path.is_file() or path.is_symlink() or path.name.startswith('.') or path.stat().st_size <= 0):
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
        g['defaultTitle'] = 'SBS {} {}년 모음'.format(g['program'], g['year'])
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
            self.tags.setdefault(d.get('property') or d.get('name'), d.get('content') or '')


def trusted(url):
    u = urlsplit(url)
    return (u.scheme=='https' and u.hostname in {'programs.sbs.co.kr','m.programs.sbs.co.kr','static.apis.sbs.co.kr','img.sbs.co.kr','img2.sbs.co.kr','img3.sbs.co.kr','img4.sbs.co.kr'}
            and not u.username and not u.password and u.port in (None,443))


class SbsRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not trusted(newurl):
            raise Problem('SBS 외부로 연결되는 주소는 사용할 수 없습니다.')
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def fetch(url):
    if not trusted(url):
        raise Problem('SBS 공식 주소를 확인하지 못했습니다.')
    with build_opener(SbsRedirect).open(Request(url, headers={'User-Agent':'Mozilla/5.0'}),timeout=14) as r:
        raw = r.read(10*1024*1024 + 1)
    if not raw or len(raw)>10*1024*1024:
        raise Problem('공식 자료의 용량을 확인하세요.')
    return raw


def program_details(g, home=''):
    slug=g.get('slug','')
    if home:
        match=re.fullmatch(r'https://(?:m\.)?programs\.sbs\.co\.kr/[\w-]+/([\w-]+)(?:/.*)?',home.strip())
        if not match:
            raise Problem('SBS 프로그램 홈페이지 주소를 확인하세요.')
        slug=match[1]
    if not re.fullmatch(r'[\w-]{1,100}',slug):
        raise Problem('공식 주소 지정에서 SBS 프로그램 홈페이지를 입력하세요.')
    data=json.loads(fetch('https://static.apis.sbs.co.kr/program-api/1.0/menu/'+slug+'?platform=pc').decode('utf-8-sig'))
    program=data['program']
    if str(program.get('fullprogramid'))!=g['programId']:
        raise Problem('선택한 방송과 홈페이지의 프로그램 번호가 다릅니다.')
    home=urljoin('https://programs.sbs.co.kr/',program.get('template_main_url') or '').replace('http://','https://',1)
    if not trusted(home) or urlsplit(home).hostname not in ('programs.sbs.co.kr','m.programs.sbs.co.kr'):
        raise Problem('공식 홈페이지 주소를 확인하세요.')
    home=home.rstrip('/')+'/main'
    page=fetch(home).decode('utf-8-sig')
    meta=Metadata()
    meta.feed(page)
    # Some SBS pages contain literal line breaks inside JSON-LD strings.
    body=''
    for block in re.findall(r'<script\b[^>]*application/ld\+json[^>]*>(.*?)</script>',page,re.I|re.S):
        try:
            info=json.loads(block.strip(),strict=False)
            if isinstance(info,dict) and info.get('description'):
                body=info['description']
                break
        except ValueError:
            m=re.search(r'"description"\s*:\s*"(.*?)"\s*,\s*"[\w@]+"\s*:',block,re.S)
            if m:
                body=m.group(1)
                break
    body=body or meta.tags.get('og:description','') or program.get('broaddate','')
    body=re.sub(r'<br\s*/?>','\n',body,flags=re.I)
    body=html.unescape(re.sub('<[^>]*>','',body)).replace('\r','').strip()
    image=urljoin(home,program.get('shareimg') or meta.tags.get('og:image','')).replace('http://','https://',1)
    if not body or image==home or not trusted(image):
        raise Problem('SBS 프로그램 소개와 대표 이미지를 확인하세요.')
    return dict(home=home,body=re.sub(r'\n{3,}','\n\n',body),image=image,program=program['title'])


def cache_path(g):
    return STATE/'programs'/signature(g['programId'])


def load_meta(g,refresh=False,home=''):
    from PIL import Image
    folder = cache_path(g)
    if not refresh and not home and (folder/'meta.json').is_file():
        d = read(folder/'meta.json')
        if (folder/d['file']).is_file():
            return d
    meta = program_details(g,home)
    content = fetch(meta['image'])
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
