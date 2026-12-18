import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import base64
import json
import contextlib
import library as lib
import hdisk
import file7


def send(**data):
    sys.__stdout__.write(json.dumps(data,ensure_ascii=True)+'\n')
    sys.__stdout__.flush()


def summary(key):
    item=lib.read(hdisk.record_path(key),{})
    result={k:v for k,v in item.items() if k in ('state','title','board','postId')}
    if item.get('state')=='done' and item.get('archiveId'):
        result.update(backup=file7.status(item),attachments=item['files'])
    return result


def dispatch(cmd,p):
    if cmd=='groups':
        return [dict(g,registration=summary(g['key'])) for g in lib.catalogue()]
    if cmd=='meta':
        g=lib.find_group(p['key'])
        d=lib.load_meta(g,p.get('refresh'),p.get('home',''))
        img,content=lib.cover(g,d)
        mime='jpeg' if img.suffix=='.jpg' else img.suffix[1:]
        return dict(d,src='data:image/'+mime+';base64,'+base64.b64encode(content).decode())
    if cmd=='boards':
        return [dict(key=i['key'],label=i['label']) for i in hdisk.boards()]
    if cmd=='publish':
        hdisk.publish(p,lambda text:send(progress=text))
        return summary(p['key'])
    if cmd=='reconcile':
        hdisk.reconcile(p['key'])
        return summary(p['key'])
    raise lib.Problem('알 수 없는 요청입니다.')


if __name__=='__main__':
    with contextlib.redirect_stdout(sys.stderr):
        try:
            obj=json.loads(sys.stdin.buffer.read().decode('utf8'))
            send(result=dispatch(sys.argv[1],obj))
        except lib.Problem as e:
            send(error=str(e))
        except Exception as e:
            # Raw FTP/HTTP errors may contain account information.
            kind=type(e).__name__
            advice={'boards':'H-DISK 계정과 메뉴 조회 연결을 확인하세요.',
                    'groups':'다운로더의 완료 기록을 확인하세요.',
                    'meta':'SBS 공식 홈페이지와 인터넷 연결을 확인하세요.',
                    'publish':'등록이 끝나지 않았습니다. 등록 상태를 확인한 뒤 재시도하세요.',
                    'reconcile':'등록 결과 조회에 실패했습니다. 전송을 반복하지 말고 다시 조회하세요.'}
            send(error=advice.get(sys.argv[1],'작업 오류')+' ('+kind+')')
