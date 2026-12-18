import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import library as lib
import hdisk
import file7


class Tests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        for key,value in [('SOURCE',self.root/'test.json'),('STATE',self.root/'state')]:
            p=patch.object(lib,key,value)
            p.start()
            self.addCleanup(p.stop)
        p=patch.object(file7,'ROOT',self.root/'queue')
        p.start()
        self.addCleanup(p.stop)
        self.rows=[]
        for i,year in enumerate(['2006','2006','2007']):
            path=self.root/'세계테마기행'/year/(year+'-07-07 '+str(i)+'회.mp4')
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(b'test-data')
            self.rows.append(dict(id=str(22000001100+i),date=year+'-07-07',programId='trip-01BP0PAPD0000000013',
                                  programTitle='세계테마기행',final=str(path),status='완료'))
        self.store()

    def store(self):
        lib.write(lib.SOURCE,dict(jobs=self.rows,episodes=[],completed={r['id']:r['final'] for r in self.rows if r['status']=='완료'}))

    def test_year_title(self):
        a,b=lib.catalogue()
        self.assertEqual(a['defaultTitle'],'EBS 세계테마기행 2006년 모음')
        self.assertEqual([len(a['files']),len(b['files'])],[2,1])
        self.assertEqual(len({f['id'] for f in a['files']}),2)

    def test_incomplete_and_missing(self):
        self.rows[0]['status']='다운로드'
        self.rows[1]['final']+='.opdownload'
        self.store()
        g=lib.catalogue()[0]
        self.assertEqual((len(g['files']),g['pending'],g['missing']),(0,1,1))

    def test_preserve_cleared_history(self):
        data=lib.read(lib.SOURCE)
        data['history']={r['id']:r for r in data.pop('jobs')}
        self.assertEqual([len(g['files']) for g in lib.catalogue(data)],[2,1])
        data['jobs']=[dict(self.rows[0],status='중단',yearHeld=True)]
        first=lib.catalogue(data)[0]
        self.assertEqual((first['pending'],len(first['files'])),(1,1))

    def test_wrong_date_or_record_cannot_be_attached(self):
        data=lib.read(lib.SOURCE)
        data['jobs'][0]['date']='2006-07-01'
        data['completed'][self.rows[1]['id']]='elsewhere.mp4'
        self.assertEqual(lib.catalogue(data)[0]['missing'],2)

    def test_trip_uses_step_id_instead_of_shared_site_image(self):
        def card(step):
            return f'<div class="programe_box"><a href="/worldtrip/replay?stepId={step}"><img src="/webfile/bhp/{step}.jpg"></a><dd> 여행 &amp; {step} </dd></div>'
        page='<meta property="og:image" content="wrong">'+card(10)+card(11)
        self.assertEqual(lib.trip_card(page,'11'),('https://static.ebs.co.kr/images/bhp/11.jpg','여행 & 11'))
        self.assertEqual(lib.trip_card(page,'1'),('',''))

    def test_official_source_requires_matching_program(self):
        group=lib.catalogue()[0]
        with patch.object(lib,'fetch',return_value=b'<meta property="og:title" content="wrong">'):
            with self.assertRaises(lib.Problem):
                lib.program_details(group,'https://home.ebs.co.kr/pdlog/main')
        with patch.object(lib,'fetch',side_effect=AssertionError('external network')):
            for url in ['https://home.ebs.co.kr.example.com/','https://user@home.ebs.co.kr/','http://home.ebs.co.kr/']:
                with self.assertRaises(lib.Problem):
                    lib.program_details(group,url)

    def test_no_confirm(self):
        with self.assertRaises(lib.Problem):hdisk.publish({},print)

    def test_old_selection(self):
        g=lib.catalogue()[0]
        p=dict(confirmed=True,key=g['key'],title='title',body='body',stamp=g['stamp'])
        self.rows[0]['status']='대기'
        self.store()
        with self.assertRaisesRegex(lib.Problem,'변경'):hdisk.publish(p,print)

    def test_skipped_and_held(self):
        self.rows[0]['status']='건너뜀'
        self.rows[1].update(status='중단',yearHeld=True)
        self.store()
        g=lib.catalogue()[0]
        self.assertEqual((g['skipped'],g['pending'],len(g['files'])),(1,1,0))

    def fake_publish(self,fail_handoff=False):
        app=Path(__file__).resolve().parent
        if not any(p.is_file() for p in (app/'client.zip',app/'out'/'client.zip')):
            self.skipTest('Requires the local H-DISK client (build.py --client-only)')
        hdisk.engine()
        from integrations.hdisk_uploader import shared_queue as q,local_archive as a
        self.queue=q.UploadQueue(file7.ROOT)
        with self.queue.database():pass
        class Settings:
            def get_bool(self,section,key,default):return key in ('direct_db','enabled')
            def get(self,*args):return args[-1] if args[:1]==('archive',) else 'test'
            def secret(self,*args):return 'test'
        self.settings=Settings()
        a.Archive(self.queue,self.settings,None,transport=object()).close()
        api,_,_,_=hdisk.engine()
        g=lib.catalogue()[0]
        img=b'fake-image'
        meta={'sha':lib.digest(img),'file':lib.digest(img)+'.jpg'}
        lib.write(lib.cache_path(g)/'meta.json',meta)
        lib.write(lib.cache_path(g)/meta['file'],img)
        board=dict(label='test',key='board',target=dict(clubid='club',mainCode='m',subCode='s',boardCode='b'))
        payload=dict(confirmed=True,title='내가 정한 제목',body='공식 소개',stamp=g['stamp'],key=g['key'],
                     board='board',label='test',image=meta['sha'])
        calls=[]
        class Fake:
            def status(self,request):return None
            def call(self,method,endpoint,data,**kw):
                calls.append(endpoint)
                if endpoint=='/images':
                    return {'data':{'assetToken':'local-only','sha256':data['sha256']}}
                assert endpoint=='/publish'
                assert data['title']=='내가 정한 제목'
                assert data['bodyBlocks']==[{'type':'image','index':0},{'type':'text','text':'공식 소개'}]
                assert data['contentsText']=='공식 소개'
                assert len(data['files'])==2
                return {'data':dict(flag='COMMITTED',requestId=data['requestId'],postId=9,shareId=10,
                    sourceImages=[{'url':'/screenshots/bbs_photo/__1234.jpg','alt':g['program']}],
                    files=[dict(filename=f['relativePath'],size=f['size'],fileId=i,storedName=f"{i:032x}_{f['size']}")
                           for i,f in enumerate(data['files'],1)])}
        with patch.object(hdisk,'connection',return_value=(self.settings,Fake())),patch.object(hdisk,'boards',return_value=[board]), \
             patch.object(api,'upload_plan',return_value={'files':[]}),patch.object(api,'transfer') as transfer:
            if fail_handoff:
                with patch.object(api,'save_collector_receipt',side_effect=OSError('busy')):
                    with self.assertRaisesRegex(lib.Problem,'백업 접수'):
                        hdisk.publish(payload,lambda text:None)
                self.assertFalse(list(self.queue.pending()))
                self.assertEqual(file7.status(lib.read(hdisk.record_path(g['key']))),'retry')
                answer=hdisk.reconcile(g['key'])
                self.assertEqual(hdisk.reconcile(g['key']),answer)
            else:
                answer=hdisk.publish(payload,lambda text:None)
            self.assertEqual(answer['postId'],'9')
            self.assertEqual(calls,['/images','/publish'])
            self.assertEqual(transfer.call_count,1)
            with self.assertRaisesRegex(lib.Problem,'중복'):hdisk.publish(payload,lambda text:None)
            self.assertTrue(all(Path(r['final']).read_bytes()==b'test-data' for r in self.rows))

        return answer

    def test_fake_publish_and_guard(self):
        record=self.fake_publish()
        self.assertEqual(file7.status(record),'waiting')
        self.assertFalse(list(self.queue.pending()))

    def run_archive(self,record,allow=True):
        from integrations.hdisk_uploader import local_archive as a,archive_transport as at
        import uuid
        class Writer:
            def locate(self,name):return None
            def record(self,target,receipt):
                return dict(target,id=str(uuid.uuid4()),flag='LOCAL_COPY_RECORDED',
                            state='LOCAL_COPIED',canDeleteSource=allow)
        root=self.root/'backup'
        worker=a.Archive(self.queue,self.settings,None,transport=at.SmbArchive(self.root/'mock.json'),
                         direct_writer=Writer())
        worker.direct_roots={'disk':dict(root=root,basePath='/disk',uuid='disk',freeBytes=10**12)}
        try:
            result=worker.archive(record['archiveId'])
            if not result and allow:
                print(lib.read(self.queue.index(record['archiveId'])/'local-archive-status.json'))
            return result
        finally:
            worker.close()

    def test_archive_success(self):
        record=self.fake_publish()
        other=Path(self.rows[0]['final']).with_name('extra.mp4')
        other.write_bytes(b'unrelated')
        with patch('hashlib.file_digest',side_effect=AssertionError('extra digest')):
            self.assertTrue(self.run_archive(record))
        self.assertEqual(file7.status(record),'done')
        import worker
        group=worker.dispatch('groups',{})[0]
        self.assertEqual(group['missing'],0)
        self.assertEqual(group['registration']['backup'],'done')
        self.assertEqual(len(group['registration']['attachments']),2)
        self.assertEqual([Path(r['final']).exists() for r in self.rows],[False,False,True])
        self.assertTrue(other.exists())
        self.assertEqual([p.read_bytes() for p in (self.root/'backup'/'h_upload').iterdir() if p.is_file() and not p.name.startswith('.')],[b'test-data']*2)

    def test_archive_no_ack(self):
        record=self.fake_publish()
        self.assertFalse(self.run_archive(record,False))
        self.assertTrue(all(Path(r['final']).exists() for r in self.rows))
        self.assertEqual(file7.status(record),'held')
        self.assertTrue(self.run_archive(record))

    def test_handoff_failure_does_not_republish(self):
        record=self.fake_publish(fail_handoff=True)
        self.assertEqual(file7.status(record),'waiting')
        self.assertFalse(list(self.queue.pending()))
        self.assertTrue(self.run_archive(record))

    def test_changed_source_retained(self):
        record=self.fake_publish()
        path=Path(self.rows[0]['final'])
        path.write_bytes(b'new-video')
        self.assertFalse(self.run_archive(record,False))
        self.assertEqual(path.read_bytes(),b'new-video')
        self.assertFalse((self.root/'backup'/'h_upload').exists())

    def test_uncertain_receipt(self):
        g=lib.catalogue()[0]
        lib.write(hdisk.record_path(g['key']),dict(state='publishing',requestId='sample'))
        class Fake:
            def status(self,r):return None
        with patch.object(hdisk,'connection',return_value=(None,Fake())):
            with self.assertRaises(lib.Problem):hdisk.reconcile(g['key'])
        self.assertEqual(lib.read(hdisk.record_path(g['key']))['state'],'publishing')


if __name__=='__main__':
    unittest.main()
