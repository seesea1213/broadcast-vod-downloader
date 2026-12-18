"""Independent H-DISK publishing with File7 handoff after receipt."""
from contextlib import ExitStack
from pathlib import Path
import os
import sys

import library as lib
import file7
from library import Problem, read, write, signature

ENGINE_DIR=Path('D:/H-DISK Folder Uploader')


def engine():
    if 'hdisk_targets' not in sys.modules:
        package=Path(__file__).resolve().parent/'client.zip'
        if not package.is_file():
            package=Path(__file__).resolve().parent/'out'/'client.zip'
        if not package.is_file():
            raise Problem('클라이언트 구성 파일을 확인하세요.')
        sys.path.insert(0,str(package))
    from integrations.hdisk_uploader import hdisk_api_uploader as api,folder_source as fs,verified_copy as vc
    import hdisk_targets as ht
    return api,fs,vc,ht


def connection():
    api,fs,_,_=engine()
    path=ENGINE_DIR/'accounts'/os.getlogin()/'uploader.ini'
    if not path.is_file():
        raise Problem('현재 Windows 사용자의 H-DISK 설정을 찾지 못했습니다.')
    settings=fs.Settings(path,queue_only=True)
    if settings.get('api','base_url','https://hahapop.com').rstrip('/')!='https://hahapop.com':
        raise Problem('H-DISK 서비스 주소를 확인하세요.')
    client=api.Api(settings)
    settings.restricted_routes=(ENGINE_DIR/'file1-file2-only.flag').is_file()
    return settings,client


def boards(pair=None):
    _,_,_,ht=engine()
    settings,client=pair or connection()
    catalogue=ht.MenuClient(client.base).fetch(token=client.token)
    club=settings.get('settings','clubid')
    labels={(x['mainCode'],y['subCode']):x['label']+' / '+y['label'] for x in catalogue.menus for y in x['children']}
    result=[]
    for target in catalogue.targets:
        if club and str(target['clubid'])!=club:
            continue
        pair=(target['mainCode'],target['subCode'])
        if pair not in labels:
            continue
        label=labels[pair]+' · '+target['boardTitle']+' ('+str(target['clubid'])+')'
        item={k:target[k] for k in ('clubid','mainCode','subCode','boardCode')}
        result.append({'key':signature(item),'label':label,'target':item})
    if not result:
        raise Problem('등록 가능한 게시판이 없습니다. H-DISK 계정과 권한을 확인하세요.')
    return result


def record_path(key):
    return lib.STATE/'registrations'/signature(key)/'record.json'


def make_job(group,meta,title,body,board):
    _,fs,_,_=engine()
    files=[Path(f['path']) for f in group['files']]
    if not files or len({f.name.casefold() for f in files})!=len(files) or len({f.parent for f in files})!=1:
        raise Problem('연도 폴더의 완료 파일과 중복 이름을 확인하세요.')
    path,content=lib.cover(group,meta)
    image=fs.SourceImage(path,len(content),meta['sha'],group['program'])
    target=fs.Target(*(board['target'][k] for k in ('clubid','mainCode','subCode','boardCode')))
    blocks=[{'type':'image','index':0},{'type':'text','text':body}]
    fs.validate_body_blocks(blocks,1)
    return fs.Job('sbs-year-'+group['key'],'crawler',files[0].parent,title,body,target,files,group['key'],
                  images=[image],body_blocks=blocks)


def verify_receipt(receipt,request_id,record):
    api,_,_,_=engine()
    api.require_receipt(receipt,request_id)
    api.check_image_receipt(receipt,[{'alt':record['program']}],record['files'])
    return str(receipt['postId'])


def finish(path,record,receipt,pair):
    post_id=verify_receipt(receipt,record['requestId'],record)
    write(path.with_name('receipt.json'),receipt)
    record.update(postId=post_id,state='done')
    write(path,record)
    if record.get('archiveId'):
        handoff(path,record,pair)
    return record


def handoff(path,record,pair):
    try:
        file7.submit(path,record,*pair)
    except Exception as error:
        raise Problem('게시 완료 · File7 백업 접수 확인이 필요합니다. 백업 재시도로 이어가세요. ('+
                      type(error).__name__+')') from None


def reconcile(key):
    path=record_path(key)
    record=read(path,{})
    if not record.get('requestId'):
        raise Problem('조회할 등록 요청이 없습니다.')
    if record.get('state')=='done':
        if file7.status(record)=='retry':
            handoff(path,record,connection())
        return record
    pair=connection()
    _,client=pair
    receipt=client.status(record['requestId'])
    if not receipt:
        raise Problem('등록 완료 영수증이 아직 없습니다. 재전송하지 않고 확인을 보류합니다.')
    return finish(path,record,receipt,pair)


def publish(payload,progress):
    if payload.get('confirmed') is not True:
        raise Problem('최종 확인이 필요합니다.')
    group=lib.find_group(payload['key'])
    path=record_path(group['key'])
    previous=read(path,{})
    if previous.get('state') in ('done','publishing'):
        raise Problem('등록 완료 또는 결과 확인 중입니다. 중복 등록을 차단했습니다.')
    title=payload['title'].strip()
    body=payload['body'].strip()
    if not title or '\n' in title or not body:
        raise Problem('제목과 방송 소개를 입력하세요.')
    if group['stamp']!=payload['stamp']:
        raise Problem('완료 목록이 변경됐습니다. 새로고침 후 다시 확인하세요.')
    if group['pending'] or group['missing']:
        raise Problem('대기·중단·누락 회차가 있습니다. 해당 연도의 작업 상태를 확인하세요.')
    meta=read(lib.cache_path(group)/'meta.json',{})
    if not meta.get('sha') or meta.get('sha')!=payload['image']:
        raise Problem('대표 이미지를 다시 확인하세요.')
    progress('게시판 권한 확인 중')
    pair=connection()
    settings,client=pair
    file7.check_settings(settings)
    board=next((b for b in boards(pair) if b['key']==payload['board'] and b['label']==payload['label']),None)
    if not board:
        raise Problem('게시판 정보가 바뀌었습니다. 다시 선택하세요.')
    if not settings.get('ftp','username') or not settings.secret('ftp'):
        raise Problem('H-DISK FTP 설정을 확인하세요.')
    job=make_job(group,meta,title,body,board)
    api,fs,vc,_=engine()
    stamp=signature([group['stamp'],title,body,meta['sha'],board['key']])
    if previous and previous.get('stamp')!=stamp:
        raise Problem('기존 전송 준비 내역과 다릅니다. 변경 전 제목과 파일, 게시판을 확인하세요.')
    with ExitStack() as stack:
        inspected=[]
        handles={}
        stamps=[]
        for i,(file,stored) in enumerate(zip(job.files,group['files']),1):
            progress(f'첨부 검사 {i} / {len(job.files)}')
            stream=stack.enter_context(vc.open_protected(file))
            stat=os.fstat(stream.fileno())
            if str(stat.st_mtime_ns)!=stored['modified'] or stat.st_size!=stored['size']:
                raise Problem('영상이 변경되었습니다. 확인 후 다시 시도하세요.')
            handles[file]=stream
            stamps.append(vc.copy_stamp(stream))
            inspected.append(fs.inspect_file(file,stream,include_media=False))
        record=previous
        if not record:
            progress('대표 이미지 등록 중')
            assets=api.upload_source_images(client,job)
            request=api.make_manifest(settings,job,inspected,assets)
            record=dict(state='prepared',stamp=stamp,title=title,board=board['label'],program=group['program'],
                        requestId=request['requestId'],files=[dict(path=f['relativePath'],size=f['size']) for f in request['files']])
            write(path.with_name('request.json'),request)
        else:
            request=read(path.with_name('request.json'))
            if not request or request!=api.make_manifest(settings,job,inspected,request['sourceImages']):
                raise Problem('기존 요청과 현재 파일이 다릅니다. 전송을 멈췄습니다.')
        record['episodeIds']=[f['id'] for f in group['files']]
        record['archiveId']=file7.prepare(path,job,request,stamps)
        write(path,record)
        request_id=record['requestId']
        receipt=client.status(request_id)
        if not receipt:
            progress('저장 위치 확인 중')
            plan=api.upload_plan(client,settings,request)
            progress('H-DISK에 영상 전송 중 · '+str(len(inspected))+'편')
            api.transfer(settings,inspected,plan['files'],request_id,locked_files=handles,
                         checkpoint=path.with_name('ftp-progress.json'))
            for f in inspected:
                fs.enforce_source_unchanged(f)
            record['state']='publishing'
            write(path,record)
            progress('게시글 등록 결과 확인 중')
            receipt=client.call('POST','/publish',request)['data']
    progress('게시 결과 확인 및 File7 백업 접수 중')
    return finish(path,record,receipt,pair)
