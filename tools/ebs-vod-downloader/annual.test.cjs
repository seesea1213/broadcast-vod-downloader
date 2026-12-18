'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const a=require('./annual.cjs'),{ProgrammeQueue}=require('./queue.cjs');
const program={id:'p',title:'세계테마기행'};
const row=(id,date,title='봄: 제주/바다')=>({id:String(id),date,title,seriesId:'week'});
function fixture(t){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ebs-annual-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 return {folder,programFolders:{},names:{},completed:{}};
}
test('dates, distinct lecture IDs, series and invalid dates',t=>{
 const s=fixture(t),jobs=[];
 const rows=a.sortRows([row(3,'2024.01.01'),row(2,'2023.12.31'),row(1,'2023.02.29'),row(2,'2023.12.31')]);
 assert.deepEqual(rows.map(r=>r.id),['2','3','1']);
 assert.equal(rows[0].seriesId,'week');
 assert.deepEqual(a.enqueue(jobs,rows,program,s,['1','3','2']),{added:2,skipped:1});
 assert.equal(jobs[0].final,path.join(s.folder,program.title,'2023','2023-12-31 봄： 제주／바다.mp4'));
 assert.equal(jobs[1].year,'2024');
});
test('same date and title survive reverse selection and subsequent restarts',t=>{
 const s=fixture(t),jobs=[],rows=a.sortRows([row(1,'2025.02.02'),row(2,'2025.02.02')]);
 a.enqueue(jobs,rows,program,s,['2']);a.enqueue(jobs,rows,program,s,['1']);
 assert.match(jobs[0].final,/ \[2\]\.mp4$/);
 assert.notEqual(jobs[0].final,jobs[1].final);
 fs.mkdirSync(jobs[0].folder,{recursive:true});fs.writeFileSync(jobs[0].final,'saved');
 a.markSaved(rows,program,s);assert.ok(rows[1].saved);assert.ok(!rows[0].saved);
 assert.equal(a.enqueue([],rows,program,s,['2']).added,0);
});
test('previous settings and saved files survive a root change',t=>{
 const s=fixture(t),jobs=[],rows=a.sortRows([row(1,'2025.02.02'),row(2,'2025.03.02')]);
 s.completed['2']=path.join(s.folder,'legacy.mp4');fs.writeFileSync(s.completed['2'],'legacy');
 a.enqueue(jobs,rows,program,s,['1','2']);assert.equal(jobs.length,1);
 const old=jobs[0].final;jobs[0].status='중단';s.programFolders.p=path.join(s.folder,'custom');
 a.markSaved(rows,program,s);assert.ok(rows[1].saved);
 assert.equal(a.resume(jobs,s),1);assert.equal(jobs[0].final,old);
 assert.equal(a.rootPath(program,s),s.programFolders.p);
});
test('a conflicting empty file cannot stop other selected episodes',t=>{
 const s=fixture(t),jobs=[],rows=a.sortRows([row(1,'2025.02.02'),row(2,'2025.03.02')]);
 const first=a.plan(rows[0],program,a.rootPath(program,s),{});
 fs.mkdirSync(first.folder,{recursive:true});fs.writeFileSync(first.final,'');
 assert.equal(a.enqueue(jobs,rows,program,s,['1','2']).added,1);
 assert.deepEqual(jobs.map(j=>j.status),['실패','대기']);
});
const tick=()=>new Promise(r=>setImmediate(r));
test('hold pending rows only, continue current transfers, resume held after restart',async t=>{
 const s=fixture(t),jobs=[],rows=a.sortRows([1,2,3,4].map(i=>row(i,'2024.03.0'+i)));
 a.enqueue(jobs,rows,program,s,['1','2','3','4']);
 const gates=[];
 const q=new ProgrammeQueue({jobs:()=>jobs,limit:()=>1,perProgram:()=>2,run:async j=>{
  await new Promise(r=>gates.push(r));j.status='완료';
 }});
 q.start();await tick();assert.equal(q.tasks.size,2);assert.equal(q.holdYear('p','2024'),2);
 assert.equal(q.holdYear('p','2024'),0);assert.equal(q.tasks.size,2);
 gates.forEach(r=>r());await tick();assert.equal(q.running,false);
 jobs.splice(0,jobs.length,...a.restore(JSON.parse(JSON.stringify(jobs))));
 assert.equal(a.resume(q.resumeCandidates('p','2024',false),s),0);
 assert.equal(a.resume(q.resumeCandidates('p','2024',true),s),2);
 assert.deepEqual(jobs.map(j=>j.status),['완료','완료','대기','대기']);
 assert.deepEqual(a.restore(jobs).map(j=>j.status),['완료','완료','중단','중단']);
});
test('two slots prefer an additional show and pause after current keeps held rows',async()=>{
 const jobs=['a','a','b','b'].map((p,i)=>({id:String(i),programId:p,year:'2025',status:'대기'}));
 const gates=[],q=new ProgrammeQueue({jobs:()=>jobs,limit:()=>2,perProgram:()=>2,run:async j=>{
  await new Promise(r=>gates.push(r));j.status='완료';
 }});
 q.start();await tick();assert.deepEqual([...q.tasks.keys()].map(j=>j.id),['0','2']);
 q.holdYear('a','2025');q.pauseGroup('a');q.pauseGroup('b');
 assert.throws(()=>q.resumeCandidates('a','2025',true));gates.forEach(r=>r());await tick();
 assert.equal(jobs[1].yearHeld,true);assert.equal(jobs[3].status,'중단');assert.ok(!jobs[3].yearHeld);
});

test('clearing completed jobs keeps only local catalogue fields and excludes backed up IDs',t=>{
 const s=fixture(t),jobs=[],rows=a.sortRows([row(1,'2024.01.01'),row(2,'2024.01.02')]);
 a.enqueue(jobs,rows,program,s,['1','2'],new Set());
 jobs[0].status='완료';s.completed['1']=jobs[0].final;
 for(const job of jobs)a.remember(job,s);
 assert.deepEqual(Object.keys(s.history),['1']);
 assert.equal(s.history['1'].programTitle,program.title);
 assert.equal(s.history['1'].page,undefined);
 const folder=path.join(s.folder,'EBS Year Uploader','registrations','a'.repeat(64));
 fs.mkdirSync(folder,{recursive:true});
 const file=path.join(folder,'record.json');
 fs.writeFileSync(file,JSON.stringify({state:'done',postId:3,episodeIds:['1']}));
 assert.equal(a.posted(s.folder).size,0);
 fs.writeFileSync(file,JSON.stringify({state:'done',postId:3,archiveId:'mock',episodeIds:['1']}));
 const ids=a.posted(s.folder);
 a.markSaved(rows,program,s,ids);assert.equal(rows[0].saved,'게시 완료');
 assert.deepEqual(a.enqueue([],rows,program,s,['1','2'],ids),{added:1,skipped:1});
 jobs[0].status='중단';assert.equal(a.resume([jobs[0]],s,ids),0);
 assert.equal(jobs[0].detail,'게시 완료');
});
