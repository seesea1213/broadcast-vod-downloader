const {test}=require('node:test'),assert=require('node:assert/strict');
const core=require('./core.cjs'),{lineReader,runProcess}=require('./process-runner.cjs'),{createStatePublisher}=require('./state-updates.cjs');
test('filenames decode decimal, hex, named and nested HTML entities while preserving Unicode',()=>{
 const title='1533회 국악계 &#8212; 침묵 &#8211; 제자들 &#x2014; &mdash; &ndash; &amp;#8211; &lsquo;이야기&rsquo;';
 assert.equal(core.episodeFileName({title,date:'2026-12-15'}),'1533회 국악계 — 침묵 – 제자들 — — – – ‘이야기’ (2026.12.15)');
 assert.equal(core.cleanName('A&nbsp;&amp;&nbsp;B'),'A & B');
 assert.doesNotThrow(()=>core.cleanName('&#x110000; &#55296;'));
 assert.equal(core.cleanName('CON'),'_CON');assert.equal(core.cleanName('제목: A/B?'),'제목 A B');
 const ep=core.episode({mediaid:'1',ContentId:'1',ContentNumber:'1',ContentTitle:'제목 &#8212; 끝',content:{contentnumber:1,contenttitle:'제목 &#8212; 끝'}});
 assert.equal(ep.title,'1회 제목 — 끝');
});
test('a burst of progress only publishes the latest state twice per second and releases its timer',()=>{
 let now=1000,next=0,current='',timerId=0;const timers=new Map(),sent=[];
 const publisher=createStatePublisher(()=>sent.push(current),{now:()=>now,setTimer:(fn,delay)=>{timers.set(++timerId,{fn,delay});return timerId;},clearTimer:id=>timers.delete(id)});
 current='처음';publisher.notify();
 for(let i=0;i<10000;i++){current='진행 '+i;publisher.notify();}
 assert.equal(sent.length,1);assert.equal(timers.size,1);
 now+=500;const entry=timers.values().next().value;timers.clear();entry.fn();assert.deepEqual(sent,['처음','진행 9999']);
 current='완료';publisher.notify();assert.equal(timers.size,1);publisher.close();assert.equal(timers.size,0);publisher.notify();assert.equal(sent.length,2);
});
test('unterminated process output stays bounded and split UTF-8 characters are preserved',()=>{
 const lines=[],reader=lineReader(line=>lines.push(line)),text=Buffer.from('국악계 — 제자들\r');
 for(const byte of text)reader.write(Buffer.from([byte]));assert.equal(lines[0],'국악계 — 제자들');
 for(let i=0;i<1000;i++)reader.write(Buffer.alloc(2048,120));assert.ok(reader.pendingLength<=8192);reader.end();assert.equal(lines.at(-1).length,8192);assert.equal(reader.pendingLength,0);
});
test('aborting one download process keeps a second process alive and preserves its Unicode output',async()=>{
 const controller=new AbortController(),a={},b={};
 const stopped=runProcess(process.execPath,['-e','console.log("ready");setTimeout(()=>process.exit(2),5000)'],a,controller.signal,()=>{if(a.detail==='ready')controller.abort();});
 const completed=runProcess(process.execPath,['-e','setTimeout(()=>console.log("정상 — 완료"),1000)'],b,new AbortController().signal);
 await assert.rejects(stopped,/사용자 중단/);await completed;assert.equal(b.detail,'정상 — 완료');
});
test('committed rate is per transfer, expires on stalls and excludes previously saved bytes',()=>{
 const {recordCommit,savedRate}=require('./process-runner.cjs');
 const a={},b={};recordCommit(a,0,0);recordCommit(b,0,0);
 assert.equal(savedRate(a,500),null);recordCommit(a,2000,2000);recordCommit(b,3000,2000);
 assert.equal(savedRate(a,2000)+savedRate(b,2000),2500);
 assert.equal(savedRate(a,23000),0);
 recordCommit(a,0,24000);recordCommit(a,4000,26000);assert.equal(savedRate(a,26000),2000);
 assert.equal(JSON.stringify(a),'{}');
});
test('the transfer meter consumes plugin counters without replacing progress or errors',async()=>{
 const {savedRate}=require('./process-runner.cjs'),job={};let gotRate=false;
 await runProcess(process.execPath,['-e',`console.log('progress');console.log('[SBS_COMMIT] 0');setTimeout(()=>console.log('[SBS_COMMIT] 12345'),1100)`],job,new AbortController().signal,()=>{if(savedRate(job)>0)gotRate=true;});
 assert.ok(gotRate);assert.equal(job.detail,'progress');assert.equal(savedRate(job),null);
});
