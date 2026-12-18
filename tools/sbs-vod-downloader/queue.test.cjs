const {test}=require('node:test');const assert=require('node:assert/strict');const {ProgrammeQueue}=require('./queue.cjs');
const tick=()=>new Promise(r=>setImmediate(r));
test('different programmes overlap, same programme stays sequential, and later additions use a free slot immediately',async()=>{
 const jobs=[{id:'A1',programId:'A',status:'대기',folder:'F:/A'},{id:'A2',programId:'A',status:'대기',folder:'F:/A'}];const started=[],gates=new Map();let finished=0;
 const q=new ProgrammeQueue({jobs:()=>jobs,limit:()=>2,run:async j=>{started.push(j.id);await new Promise(r=>gates.set(j.id,r));j.status='완료';},finish:()=>finished++});
 q.start();await tick();assert.deepEqual(started,['A1']);
 jobs.push({id:'B1',programId:'B',status:'대기',folder:'G:/B'});q.start();await tick();assert.deepEqual(started,['A1','B1']);assert.equal(q.tasks.size,2);
 gates.get('A1')();await tick();assert.deepEqual(started,['A1','B1','A2']);assert.equal(q.tasks.size,2);
 gates.get('B1')();gates.get('A2')();await tick();assert.equal(finished,1);assert.equal(q.running,false);assert.equal(jobs[2].folder,'G:/B');
});
test('stop leaves queued episodes stopped and prevents another download starting',async()=>{
 const jobs=[{id:'A1',programId:'A',status:'대기'},{id:'A2',programId:'A',status:'대기'}];let release,started=0;
 const q=new ProgrammeQueue({jobs:()=>jobs,limit:()=>2,run:async j=>{started++;await new Promise(r=>release=r);j.status='중단';}});
 q.start();await tick();q.stop();assert.equal(jobs[1].status,'중단');release();await tick();assert.equal(started,1);assert.equal(q.tasks.size,0);
});
for(const mode of ['finish','cancel']){
 test('one show uses two slots and can '+mode+' both without starting its next episode',async()=>{
  const jobs=['A1','A2','A3','B1'].map(id=>({id,programId:id[0],status:'대기'}));
  const gates=[],started=[];
  const q=new ProgrammeQueue({jobs:()=>jobs,limit:()=>1,perProgram:()=>2,run:async j=>{
   started.push(j.id);await new Promise(r=>gates.push(r));j.status=j.cancelRequested?'중단':'완료';
  }});
  q.start();await tick();assert.deepEqual(started,['A1','A2']);
  if(mode==='cancel')assert.equal(q.stopGroup('A').length,3);
  else {q.pauseGroup('A');assert.ok(jobs.slice(0,2).every(j=>j.stopAfterCurrent));}
  assert.equal(jobs[2].status,'중단');gates[0]();await tick();assert.equal(started.length,2);
  gates[1]();await tick();assert.deepEqual(started,['A1','A2','B1']);gates[2]();await tick();assert.equal(q.running,false);
 });
}
test('a second show takes the next free slot; the total never exceeds two',async()=>{
 const jobs=['A1','A2','A3'].map(id=>({id,programId:'A',status:'대기'}));
 const gates={},started=[];
 const q=new ProgrammeQueue({jobs:()=>jobs,limit:()=>2,perProgram:()=>2,run:async j=>{
  started.push(j.id);await new Promise(r=>gates[j.id]=r);j.status='완료';
 }});
 q.start();await tick();jobs.push({id:'B1',programId:'B',status:'대기'});q.start();await tick();
 assert.deepEqual(started,['A1','A2']);gates.A2();await tick();
 assert.deepEqual(started,['A1','A2','B1']);gates.B1();await tick();
 assert.deepEqual(started,['A1','A2','B1','A3']);gates.A1();gates.A3();await tick();assert.equal(q.tasks.size,0);
});
test('holdYear and resumeCandidates only affect waiting rows for that show and year',()=>{
 const jobs=['다운로드','대기','대기','완료','건너뜀','중단','실패','대기','대기'].map((status,i)=>({
  id:String(10000000000+i),programId:i===8?'B':'A',year:i===7?'2012':'2011',status,downloadId:i+2,since:123,final:'D:/sample/'+i+'.mp4'
 }));
 const original=structuredClone(jobs);
 const q=new ProgrammeQueue({jobs:()=>jobs,limit:()=>1,run:()=>assert.fail('unexpected transfer')});
 q.tasks.set(jobs[0],true);q.running=true;
 assert.throws(()=>q.holdYear('A',undefined));assert.throws(()=>q.resumeCandidates('A',undefined,true));
 assert.throws(()=>q.resumeCandidates('A',undefined,false));
 assert.equal(q.holdYear('A','2011'),2);assert.equal(q.holdYear('A','2011'),0);
 for(const i of [0,3,4,5,6,7,8])assert.deepEqual(jobs[i],original[i]);
 const stored=JSON.parse(JSON.stringify(jobs));
 const lib=require('./annual.cjs');
 assert.equal(lib.restore(stored).filter(j=>j.yearHeld).length,2);
 const targets=q.resumeCandidates('A','2011',true);
 assert.deepEqual(targets,[jobs[1],jobs[2]]);
 assert.equal(lib.resume(targets,{completed:{}},'A','2011',new Set()),2);
 assert.equal(q.resumeCandidates('A','2011',true).length,0);
 for(const j of targets){assert.equal(j.status,'대기');assert.equal(j.yearHeld,undefined);assert.equal(j.downloadId,original[jobs.indexOf(j)].downloadId);}
 jobs[0].stopAfterCurrent=true;assert.throws(()=>q.resumeCandidates('A','2011',true));
 assert.equal(q.tasks.size,1);
});
