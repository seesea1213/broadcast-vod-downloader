const {test}=require('node:test');const assert=require('node:assert/strict');
const {episode,episodeFileName}=require('./core.cjs');const {ProgrammeQueue}=require('./queue.cjs');
const tick=()=>new Promise(r=>setImmediate(r));
test('finish-current pause preserves the in-progress episode and suppresses only its programme next episode',async()=>{
 const jobs=['A1','A2','B1','B2'].map(id=>({id,programId:id[0],status:'대기'})),gates=new Map(),started=[];
 const q=new ProgrammeQueue({jobs:()=>jobs,limit:()=>2,run:async j=>{started.push(j.id);await new Promise(r=>gates.set(j.id,r));j.status='완료';}});
 q.start();await tick();q.pauseGroup('A');assert.equal(jobs[0].stopAfterCurrent,true);assert.equal(jobs[0].cancelRequested,undefined);assert.equal(jobs[1].status,'중단');
 gates.get('A1')();gates.get('B1')();await tick();assert.equal(jobs[0].status,'완료');assert.deepEqual(started,['A1','B1','B2']);gates.get('B2')();await tick();assert.equal(q.running,false);
});
test('filename uses broadcast calendar date verbatim, including late-night broadcasts',()=>{
 const ep=episode({mediaid:'22000641122',free:true,broaddate:'2026-12-12T23:10:00.000Z',content:{contentnumber:1515,contenttitle:'숯불 위의 덫 - 대구 보험 사망 사건 미스터리'}});
 assert.equal(episodeFileName(ep),'1515회 숯불 위의 덫 - 대구 보험 사망 사건 미스터리 (2026.12.12)');
 assert.equal(episodeFileName({title:'제목',date:''}),'제목');
});
test('stopping A stops its waiting episodes while B keeps running and advances to its next episode',async()=>{
 const jobs=['A1','A2','B1','B2'].map(id=>({id,programId:id[0],status:'대기'}));const gates=new Map(),started=[];
 const q=new ProgrammeQueue({jobs:()=>jobs,limit:()=>2,run:async j=>{started.push(j.id);await new Promise(r=>gates.set(j.id,r));j.status=j.cancelRequested?'중단':'완료';}});
 q.start();await tick();assert.deepEqual(started,['A1','B1']);
 assert.deepEqual(q.stopGroup('A').map(j=>j.id),['A1','A2']);
 assert.equal(jobs[1].status,'중단');assert.equal(jobs[2].cancelRequested,undefined);
 gates.get('A1')();await tick();assert.deepEqual(started,['A1','B1']);assert.equal(q.tasks.size,1);
 gates.get('B1')();await tick();assert.deepEqual(started,['A1','B1','B2']);
 gates.get('B2')();await tick();assert.equal(jobs[2].status,'완료');assert.equal(jobs[3].status,'완료');assert.equal(q.running,false);
});
