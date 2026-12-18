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
