"""Read only the MBC downloader's finished MP4 records and public programme pages."""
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

STATE = Path(os.environ['LOCALAPPDATA']) / 'MBC Year Uploader'
SOURCE = Path(os.environ['APPDATA']) / 'MBC 회차 다운로더' / 'official-v2.json'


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
    jobs = {j['id']: j for j in data.get('jobs', [])}
    episodes = {e['id']: e for e in data.get('episodes', [])}
    programs = {str(Path(v).resolve()).casefold(): k for k, v in data.get('programFolders', {}).items()}
    groups = {}
    published = {}
    for uid in dict.fromkeys([*jobs, *completed]):
        if not re.fullmatch(r'\d{10,24}', uid):
            continue
        e = jobs.get(uid) or episodes.get(uid) or {}
        saved = completed.get(uid) or (e.get('final') if e.get('status') == '완료' else None)
        path = Path(saved) if saved else None
        pid = e.get('programId') or e.get('parentCode')
        title = e.get('programTitle')
        date = e.get('date', '')
        if path and not pid:
            # Year directory survives clearing jobs and loading another programme.
            root = path.parent.parent
            pid = programs.get(str(root.resolve()).casefold())
            if not pid and not (data.get('folder') and root.parent == Path(data['folder'])):
                continue
            title = root.name
            pid = pid or 'folder-' + digest(str(root).casefold().encode())[:16]
            date = path.name[:10]
        if not title or not pid or not re.fullmatch(r'\d{4}-\d\d-\d\d',date):
            continue
        year = date[:4]
        key = str(pid) + '-' + year
        g = groups.setdefault(key, dict(key=key, program=title, programId=str(pid), year=year, files=[], pending=0, skipped=0, missing=0))
        if key not in published:
            record = read(STATE/'registrations'/signature(key)/'record.json', {})
            published[key] = set(record.get('episodeIds', [])) if record.get('state')=='done' else set()
        if uid in published[key]:
            continue
        if uid in jobs and e.get('status') != '완료':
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
        g['defaultTitle'] = 'MBC {} {}년 모음'.format(g['program'], g['year'])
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
    return (u.scheme=='https' and u.hostname in {'playvod.imbc.com','program.imbc.com','img.imbc.com','image.imbc.com','www.imbc.com'}
            and not u.username and not u.password and u.port in (None,443))


class MbcRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not trusted(newurl):
            raise Problem('MBC 외부로 연결되는 주소는 사용할 수 없습니다.')
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def fetch(url):
    if not trusted(url):
        raise Problem('MBC 공식 주소를 확인하지 못했습니다.')
    with build_opener(MbcRedirect).open(Request(url, headers={'User-Agent':'Mozilla/5.0'}),timeout=14) as r:
        raw = r.read(10*1024*1024 + 1)
    if not raw or len(raw)>10*1024*1024:
        raise Problem('공식 자료의 용량을 확인하세요.')
    return raw


def home_address(view):
    for pattern in [r'"isPartOf"\s*:\s*\{[^{}]*?"url"\s*:\s*"((?:https?:)?//program\.imbc\.com/[\w-]+)',
                    r'"creator"\s*:\s*\{[^{}]*?"url"\s*:\s*"((?:https?:)?//program\.imbc\.com/[\w-]+)']:
        m = re.search(pattern,view,re.I)
        if m:
            return 'https://program.imbc.com/'+m[1].rsplit('/',1)[1]
    raise Problem('프로그램 홈페이지를 찾지 못했습니다. MBC 공식 프로그램 주소를 입력하세요.')


def details(page, home, expected):
    meta = Metadata()
    meta.feed(page)
    ids = re.findall(r'\bvar\s+(?:bid|programId)\s*=\s*["\']?(\d{10,24})',page,re.I)
    if expected.isdigit() and expected not in ids:
        raise Problem('선택한 방송과 홈페이지의 프로그램 번호가 다릅니다.')
    desc = meta.tags.get('og:description','').replace('\r','')
    desc = re.sub(r'<br\s*/?>','\n',desc,flags=re.I)
    desc = re.sub(r'</?(?:div|span|p|b|strong|i|em|font|a)(?:\s[^>]*)?>','',desc,flags=re.I)
    desc = re.sub(r'\n\s*\n+', '\n\n', html.unescape(desc)).strip()
    image = urljoin(home,meta.tags.get('og:image','')).replace('http://','https://',1)
    if not desc or image==home or not trusted(image):
        raise Problem('홈페이지에서 방송 소개 또는 프로그램 대표 이미지를 찾지 못했습니다.')
    return dict(home=home,body=desc,image=image,program=meta.tags.get('og:title','').split('|')[0].strip())


def cache_path(g):
    return STATE/'programs'/signature(g['programId'])


def load_meta(g,refresh=False,home=''):
    from PIL import Image
    folder = cache_path(g)
    if not refresh and not home and (folder/'meta.json').is_file():
        d = read(folder/'meta.json')
        if (folder/d['file']).is_file():
            return d
    if not home:
        if not g['files']:
            raise Problem('먼저 저장을 완료한 회차가 필요합니다.')
        uid = g['files'][0]['id']
        home = home_address(fetch('https://playvod.imbc.com/Templete/VodView?bid='+uid).decode('utf-8-sig'))
    home = home.strip().rstrip('/')
    if not re.fullmatch(r'https://program\.imbc\.com/[\w-]+',home):
        raise Problem('https://program.imbc.com/프로그램명 형식의 공식 홈페이지를 입력하세요.')
    meta = details(fetch(home).decode('utf-8-sig'),home,g['programId'])
    if not g['programId'].isdigit() and g['program']!=meta['program']:
        raise Problem('폴더 이름과 공식 방송명이 달라 자동 연결하지 않았습니다.')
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
