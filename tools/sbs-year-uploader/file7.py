"""Hand only published SBS jobs to the installed File7 archive worker."""
from contextlib import closing, contextmanager
from pathlib import Path
from types import SimpleNamespace
import os
import sqlite3

import library as lib

ROOT = Path(os.environ['LOCALAPPDATA']) / 'H-DISK Folder Uploader' / 'queue'
ORIGIN = 'https://hahapop.com'


def check_settings(settings):
    if not (settings.get_bool('archive', 'enabled', False)
            and settings.get_bool('archive', 'direct_db', False)
            and str(settings.get('archive', 'slot', '7')) == '7'
            and (ROOT / 'queue.sqlite3').is_file()
            and (ROOT / 'collector_state/local_archive.sqlite3').is_file()):
        raise lib.Problem('현재 사용자의 File7 백업 설정과 작업 폴더를 확인하세요.')


def prepare(path, job, request, stamps):
    from integrations.hdisk_uploader import shared_queue as q
    target = request['target']
    image = job.images[0]
    image_path = 'images/' + image.path.name
    lib.write(path.parent / image_path, image.path.read_bytes())
    data = dict(
        source=dict(provider='local-folder', board_key='manual',
                    post_id=lib.signature(['sbs-year', request['requestId']])),
        target_origin=ORIGIN,
        target=dict(clubid=target['clubid'], main_code=target['mainCode'],
                    sub_code=target['subCode'], bbscode=target['boardCode']),
        direct_folder_archive=True, attachments_at_root=True,
        local_source_root=str(job.folder.resolve(strict=True)), local_metadata=[],
        files=[dict(path=f['relativePath'], size=f['size'], verified_copy=stamp)
               for f, stamp in zip(request['files'], stamps, strict=True)],
        images=[dict(path=image_path, size=image.size, sha256=image.sha256, alt=image.alt)],
        body_blocks=job.body_blocks)
    lib.write(path.with_name('archive.json'), data)
    return q.identity(data['source'], ORIGIN, data['target'])


def status(record):
    job = record.get('archiveId')
    if not job or record.get('state') != 'done':
        return ''
    try:
        db = ROOT / 'collector_state/local_archive.sqlite3'
        with closing(sqlite3.connect(db.as_uri()+'?mode=ro', uri=True, timeout=2)) as conn:
            row = conn.execute('SELECT state FROM publications WHERE job=? AND request=?',
                               (job, record['requestId'])).fetchone()
        if not row:
            return 'retry'
        if row[0] == 'DONE':
            return 'done'
        state = lib.read(ROOT / 'index' / job / 'local-archive-status.json', {})
        return 'held' if state.get('error') else 'waiting'
    except (sqlite3.Error, lib.Problem, OSError):
        return 'unknown'


def submit(path, record, settings, client):
    from integrations.hdisk_uploader import shared_queue as q, local_archive, hdisk_api_uploader as api
    check_settings(settings)
    manifest = lib.read(path.with_name('archive.json'))
    request = lib.read(path.with_name('request.json'))
    receipt = lib.read(path.with_name('receipt.json'))
    job = q.identity(manifest['source'], ORIGIN, manifest['target'])
    if (record['state'] != 'done' or job != record['archiveId']
            or request['requestId'] != record['requestId'] or str(receipt['postId']) != record['postId']):
        raise lib.Problem('등록 기록과 백업 요청이 일치하지 않습니다.')
    api.require_receipt(receipt, record['requestId'])
    api.check_image_receipt(receipt, manifest['images'], manifest['files'])

    class PublishedOnly(q.UploadQueue):
        # The installed enqueue() uses one SQLite transaction. No other process
        # can see a pending upload, even when receipt persistence fails.
        @contextmanager
        def database(self):
            with super().database() as db:
                yield db
                if not db.in_transaction:
                    raise RuntimeError('Expected queue transaction')
                api.save_collector_receipt(self.index(job), ORIGIN, SimpleNamespace(key='crawler:'+job),
                                           request, receipt, manifest['source'])
                db.execute('UPDATE tickets SET done=1 WHERE id=?', (job,))

    PublishedOnly(ROOT).enqueue(manifest, request['title'], request['contentsText'],
                                manifest['local_source_root'], image_source=path.parent)
    # Identical to the direct-db producer. The File7 worker owns copy,
    # durable acknowledgement and deletion of the original protected handle.
    with closing(local_archive.Archive(q.UploadQueue(ROOT), settings, client)) as archive:
        # The producer returns False for DB_WORKER_PENDING as well as errors.
        if not archive.archive(job) and status(record)=='retry':
            raise lib.Problem('File7 백업 접수를 다시 확인하세요.')
