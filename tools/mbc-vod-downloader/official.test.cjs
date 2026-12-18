const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const auto=require('./official.cjs'),core=require('./core.cjs'),{OperaBridge}=require('./bridge.cjs');
const program={id:'1000794100000100000',title:'라디오스타'};
const ep=(i,date='2026-12-16')=>core.episode({ProgramId:program.id,ContentId:String(1000794103407100000n+BigInt(i)),ContentTitle:'특집 &amp; 이야기',ContentNumber:String(i),DownItemId:'1577515',VodItemId:'1577512',BroadDate:date});
function tmp(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mbc-test-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;
}
const options=()=>({programFolders:{},names:{},completed:{}});
test('stop all then resume 2007 only, preserving the Opera checkpoint across restart',async()=>{
 const {ProgrammeQueue}=require('./queue.cjs');
 let jobs=Array.from({length:1007},(_,i)=>({id:String(i),programId:program.id,
   year:i<25?'2006':i<74?'2007':'2008',status:i<25?'완료':'대기'}));
 Object.assign(jobs[25],{since:100,downloadId:33,final:'original.mp4'});
 const seen=[];
 let finish;
 const done=new Promise(resolve=>{finish=resolve;});
 const queue=new ProgrammeQueue({jobs:()=>jobs,limit:()=>1,run:async j=>{seen.push(j.id);j.status='완료';},finish});
 queue.stopGroup(program.id);
 jobs=auto.restore(JSON.parse(JSON.stringify(jobs)));
 const rest=structuredClone(jobs.slice(74));
 assert.equal(auto.resumeJobs(jobs,program.id,{year:'2007',published:new Set()}),49);
 assert.equal(jobs[25].downloadId,33);assert.equal(jobs[25].since,100);assert.equal(jobs[25].final,'original.mp4');
 assert.ok(jobs.slice(25,74).every(j=>!j.cancelRequested&&!j.stopAfterCurrent));
 queue.start();await done;
 assert.deepEqual(seen,Array.from({length:49},(_,i)=>String(i+25)));
 assert.ok(jobs.slice(0,74).every(j=>j.status==='완료'));
 assert.deepEqual(jobs.slice(74),rest);
});
test('selected paused and new rows can run without resetting other jobs or replaying published rows',t=>{
 const dir=tmp(t),cfg=options(),episodes=auto.sortRows(Array.from({length:7},(_,i)=>ep(i,'2007-03-01')));
 const jobs=episodes.slice(0,6).map((e,i)=>({...e,programId:program.id,
   status:['완료','확인 필요','중단','건너뜀','중단','중단'][i],cancelRequested:true,stopAfterCurrent:true}));
 jobs[1].downloadId=33;jobs[1].since=1;episodes[1].saved=true;
 jobs[5].programId='another';
 const published=new Set([jobs[4].id]);
 const ids=episodes.filter((_,i)=>i!==2).map(e=>e.id);
 assert.deepEqual(auto.queueSelection(jobs,episodes,program,ids,dir,cfg,published),{added:1,resumed:1});
 assert.deepEqual(jobs.map(j=>j.status),['완료','대기','중단','건너뜀','중단','중단','대기']);
 assert.equal(jobs[1].downloadId,33);assert.equal(jobs[1].cancelRequested,false);
 assert.deepEqual(auto.queueSelection(jobs,episodes,program,ids,dir,cfg,published),{added:0,resumed:0});
 assert.throws(()=>auto.resumeJobs(jobs,program.id,{year:'',published}));
 assert.equal(auto.resumeJobs(jobs,program.id,{published}),1);
 assert.equal(jobs[2].status,'대기');assert.equal(jobs[4].status,'중단');assert.equal(jobs[5].status,'중단');
});
test('year uploader protects published episode IDs after local cleanup',t=>{
 const root=tmp(t);
 assert.equal(auto.publishedEpisodes(root).size,0);
 for(const [i,state] of ['done','publishing','prepared'].entries()){
  const dir=path.join(root,'MBC Year Uploader','registrations',String(i).repeat(64));
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'record.json'),JSON.stringify({state,archiveId:'x',postId:'1',episodeIds:[ep(i+1).id]}));
 }
 assert.deepEqual([...auto.publishedEpisodes(root)],[ep(1).id]);
});
test('official item ID is separate, exact IDs survive dates and special episode titles',()=>{
 const rows=auto.sortRows([ep(20),ep(2),ep(2),ep(5,'2025-12-31'),ep(1,'2026-02-31')]);
 assert.deepEqual(rows.filter(e=>!e.reason).map(e=>e.number),['5','2','20']);
 const e=rows.find(e=>e.number==='2');
 assert.equal(e.id,'1000794103407100002');assert.equal(e.downId,'1577515');assert.notEqual(e.itemId,e.downId);
 assert.match(rows.find(e=>e.number==='1').reason,/방송일/);
 assert.ok(auto.sortRows([{...e,downId:'0'}])[0].reason);
 assert.equal(core.episode({ContentNumber:'특집(',ContentTitle:'제목'}).title,'특집( 제목');
});
test('program folder override, year groups, duplicate titles and existing media',t=>{
 const dir=tmp(t),cfg=options();cfg.folder=dir;
 assert.equal(auto.rootPath(program,cfg),path.join(dir,'라디오스타'));
 cfg.programFolders[program.id]=dir;assert.equal(auto.rootPath(program,cfg),dir);
 const [e]=auto.sortRows([ep(3)]),j=auto.planJob(e,program,dir,cfg);
 assert.equal(j.final,path.join(dir,'2026','2026-12-16 3회 특집 & 이야기.mp4'));
 const other=auto.planJob({...e,id:ep(4).id},program,dir,cfg);assert.notEqual(j.final,other.final);
 fs.mkdirSync(path.dirname(j.final));fs.writeFileSync(j.final,'already here');
 assert.equal(auto.planJob(e,program,dir,cfg),null);
 assert.equal(auto.restore([{status:'다운로드',downloadId:9}])[0].status,'중단');
});
test('three sequential transfers across years publish only matching completed files',async t=>{
 const dir=tmp(t),downloads=path.join(dir,'in'),out=path.join(dir,'out'),events=[];
 fs.mkdirSync(downloads);
 const rows=auto.sortRows([ep(3,'2026-01-01'),ep(1,'2025-12-29'),ep(2,'2025-12-31')]);
 const bridge={officialTask:async(j,action)=>{
   events.push(action+j.number);
   if(action==='begin')return {state:'in_progress',id:Number(j.number),total:4,bytes:2};
   const filename=path.join(downloads,'abc_'+j.id+'_V1.mp4');fs.writeFileSync(filename,'test');
   return {state:'complete',id:Number(j.number),total:4,bytes:4,filename};
 }};
 for(const e of rows){
   const job=auto.planJob(e,program,out,options());
   await auto.runOfficial(job,{bridge,save:()=>{},change:()=>{},sleep:async()=>{},verify:async()=>'1920×1080',downloads});
   assert.equal(job.status,'완료');assert.equal(fs.readFileSync(job.final,'utf8'),'test');
 }
 assert.deepEqual(events,['begin1','check1','begin2','check2','begin3','check3']);
 assert.equal(fs.readdirSync(downloads).length,0);assert.deepEqual(fs.readdirSync(out),['2025','2026']);
});
test('missing quality skips, errors halt, restart checks previous transmission without re-click',async t=>{
 const dir=tmp(t),j=auto.planJob(auto.sortRows([ep(4)])[0],program,dir,options()),calls=[];
 const opts={save:()=>{},change:()=>{},downloads:dir,bridge:{officialTask:async(j,a)=>{calls.push(a);return {state:'missing'};}}};
 await auto.runOfficial(j,opts);assert.equal(j.status,'건너뜀');
 opts.bridge.officialTask=async(j,a)=>{calls.push(a);throw Error('403');};
 await assert.rejects(auto.runOfficial({...j,downloadId:100},opts),/403/);
 assert.deepEqual(calls,['begin','check']);
});
test('wrong episode and mismatched size cannot be filed or remove existing data',async t=>{
 const dir=tmp(t),j={...auto.planJob(auto.sortRows([ep(4)])[0],program,dir,options()),downloadId:2};
 const file=path.join(dir,'x_'+j.id+'_V1.mp4');fs.writeFileSync(file,'safe');
 const item={state:'complete',id:2,bytes:4,filename:file};
 assert.throws(()=>auto.verifyTransfer({...j,id:ep(5).id},item),/회차/);
 assert.throws(()=>auto.verifyTransfer(j,{...item,bytes:10}),/크기/);
 fs.mkdirSync(path.dirname(j.final));fs.writeFileSync(j.final,'old');
 await assert.rejects(auto.place(j,item,dir),/기존|같은/);
 assert.equal(fs.readFileSync(j.final,'utf8'),'old');assert.equal(fs.readFileSync(file,'utf8'),'safe');
});
const ext=fs.readFileSync(path.join(__dirname,'opera-extension','official.js'),'utf8');
function environment(extra={}){
 const ctx=vm.createContext({chrome:{},setTimeout,clearTimeout,...extra});vm.runInContext(ext,ctx);return ctx;
}
test('extension uses HD label, checks selection, refuses disabled buttons and other sites',()=>{
 const url='https://playvod.imbc.com/Vod/VodDownLoadPop?Itemid=1577515';
 let clicks=0;
 const radio={checked:false,value:'123',click(){this.checked=true;}};
 const label={textContent:'초고화질'};
 const button={textContent:'다운로드(Download)',click(){clicks++;},getClientRects:()=>[1],classList:{contains:()=>false}};
 const ctx=environment({location:{href:url},getComputedStyle:()=>({visibility:'visible'}),document:{readyState:'complete',querySelector:s=>s.startsWith('button')?button:s.startsWith('input')?radio:label}});
 assert.equal(ctx.qualityControl(url,false),'ready');assert.equal(clicks,0);
 assert.equal(ctx.qualityControl(url,true),'초고화질');assert.equal(clicks,1);assert.ok(radio.checked);
 button.disabled=true;assert.equal(ctx.qualityControl(url,true),'waiting');
 button.disabled=false;label.textContent='고화질';assert.equal(ctx.qualityControl(url,true),'waiting');assert.equal(clicks,1);
 assert.equal(ctx.qualityControl('https://example.net/',true),'waiting');
});
test('extension rejects old transfers, substring IDs and temporary files',()=>{
 const c=environment(),job={content:ep(6).id,since:Date.now()};
 const file={id:10,filename:'C:\\Downloads\\name_'+job.content+'_V1 (1).mp4',startTime:new Date().toISOString()};
 assert.ok(c.matchesTransfer(file,job));
 for(const change of [{startTime:'2001-01-01'},{filename:file.filename+'.opdownload'},{filename:file.filename.replace(job.content,job.content+'0')}]){
   assert.ok(!c.matchesTransfer({...file,...change},job));
 }
});
test('bridge validates pending start immediately before a click; abort revokes it',async()=>{
 const b=new OperaBridge();await b.start();
 try{
   const post=async(route,body)=>await (await fetch('http://127.0.0.1:'+b.port+route,{method:'POST',headers:{'X-MBC-Key':b.key},body:JSON.stringify(body)})).json();
   const page={page:ep(9).url,official:true};
   await post('/next',page);const ctl=new AbortController(),waiting=b.officialTask({...ep(9),since:Date.now()},'begin',ctl.signal);
   const {task}=await post('/next',page);assert.equal(task.headers.item,'1577515');
   assert.ok((await post('/confirm-job',task)).ok);ctl.abort();await assert.rejects(waiting,/중단/);
   assert.equal((await post('/confirm-job',task)).ok,false);
 }finally{b.close();}
});
test('only high option when ultra is absent, never standard; old skipped job can resume',()=>{
 const url='https://playvod.imbc.com/Vod/VodDownLoadPop?Itemid=1223718';
 let clicks=0;
 const high={checked:false,value:'992',click(){this.checked=true;}};
 const fields={
  'button#btnDownload':{getClientRects:()=>[1],classList:{contains:()=>false},textContent:'다운로드',click(){clicks++;}},
  'label[for="rbtBitRate2"]':{textContent:'고화질'},
  'input#rbtBitRate2[type=radio][name=quality]':high,
  'input#rbtBitRate1[name=quality]':{}
 };
 const ctx=environment({location:{href:url},getComputedStyle:()=>({visibility:'visible'}),document:{readyState:'complete',querySelector:s=>fields[s]}});
 assert.equal(ctx.qualityControl(url,true),'고화질');assert.equal(clicks,1);assert.ok(high.checked);
 delete fields['label[for="rbtBitRate2"]'];delete fields['input#rbtBitRate2[type=radio][name=quality]'];
 assert.equal(ctx.qualityControl(url,true),'missing');assert.equal(clicks,1);
 assert.equal(auto.restore([{status:'건너뜀',detail:'초고화질 미제공'}])[0].status,'중단');
});
test('explicit quality selects the requested radio even if the other option is preselected',()=>{
 const url='https://playvod.imbc.com/Vod/VodDownLoadPop?Itemid=1577515';
 const clicks=[],fields={};
 const radio=(n,quality)=>{
  const key='input#rbtBitRate'+n+'[type=radio][name=quality]';
  fields['label[for="rbtBitRate'+n+'"]']={textContent:quality};
  return fields[key]={checked:false,value:String(n),click(){ultra.checked=high.checked=false;this.checked=true;}};
 };
 const ultra=radio(3,'초고화질'),high=radio(2,'고화질');ultra.checked=true;
 fields['button#btnDownload']={getClientRects:()=>[1],classList:{contains:()=>false},textContent:'다운로드',click(){clicks.push(ultra.checked?3:2);}};
 const ctx=environment({location:{href:url},getComputedStyle:()=>({visibility:'visible'}),document:{readyState:'complete',querySelector:s=>fields[s]}});
 assert.equal(ctx.qualityControl(url,false,'high'),'ready');assert.deepEqual(clicks,[]);
 assert.equal(ctx.qualityControl(url,true,'high'),'고화질');
 assert.equal(ctx.qualityControl(url,true,'ultra'),'초고화질');
 ultra.disabled=true;assert.equal(ctx.qualityControl(url,true,'ultra'),'missing');
 assert.equal(ctx.qualityControl(url,true,'auto'),'고화질');
 ultra.disabled=false;high.disabled=true;assert.equal(ctx.qualityControl(url,true,'high'),'missing');
 assert.equal(ctx.qualityControl(url,true,'invalid'),'waiting');
 delete fields['input#rbtBitRate2[type=radio][name=quality]'];delete fields['label[for="rbtBitRate2"]'];
 assert.equal(ctx.qualityControl(url,true,'high'),'missing');
 assert.deepEqual(clicks,[2,3,2]);
});
test('quality requests cannot be picked up by a legacy extension',async()=>{
 const b=new OperaBridge();await b.start();
 try{
  const page={page:ep(9).url,official:true};
  const post=async(route,body)=>await (await fetch('http://127.0.0.1:'+b.port+route,{method:'POST',headers:{'X-MBC-Key':b.key},body:JSON.stringify(body)})).json();
  const job={...ep(9),since:Date.now(),qualityMode:'high'};
  await post('/next',page);assert.throws(()=>b.officialTask(job,'begin'),/0\.2\.1/);
  const capable={...page,qualitySelection:true,extensionVersion:'0.2.1'};
  await post('/next',capable);
  const waiting=b.officialTask(job,'begin');
  assert.equal((await post('/next',page)).task,null);
  const {task}=await post('/next',capable);
  assert.equal(task.headers.qualityMode,'high');
  await post('/result',{id:task.id,data:{state:'missing'}});assert.equal((await waiting).state,'missing');
 }finally{b.close();}
});
test('missing strict option can be retried after a mode change, with no effect on current and completed jobs',async t=>{
 const dir=tmp(t),j=auto.planJob(auto.sortRows([ep(8)])[0],program,dir,options());
 const other=[{status:'다운로드',quality:'초고화질',downloadId:10},{status:'완료'},{status:'건너뜀'}];
 const original=structuredClone(other),cfg=options();
 const opts={downloads:dir,save(){},change(){},qualityMode:'high',bridge:{qualitySelection:true,officialTask:async(job,act)=>{
  assert.equal(act,'begin');assert.equal(job.qualityMode,'high');return {state:'missing'};
 }}};
 await auto.runOfficial(j,opts);assert.equal(j.status,'건너뜀');
 auto.selectQuality(cfg,[j,...other],'high');assert.equal(j.status,'건너뜀');
 auto.selectQuality(cfg,[j,...other],'auto');assert.equal(j.status,'중단');assert.equal(j.since,undefined);
 assert.deepEqual(original,other);assert.throws(()=>auto.selectQuality(cfg,[j],'standard'));
 const resume={...j,since:23,downloadId:12,qualityMode:'ultra',quality:'초고화질'};
 opts.bridge.officialTask=async(job,act)=>{assert.equal(act,'check');assert.equal(job.qualityMode,'ultra');throw Error('existing transfer');};
 await assert.rejects(auto.runOfficial(resume,opts),/existing transfer/);
});
test('extension passes the selected mode to both official dialog checks',async()=>{
 const modeCalls=[],content=ep(9).id,item='1577515',tab={id:3,active:false,status:'complete',url:'https://playvod.imbc.com/Vod/VodDownLoadPop?Itemid='+item};
 let clicked=false;
 const ctx=environment({post:async()=>({ok:true}),chrome:{
  tabs:{get:async()=>tab,create:async()=>tab,remove:async()=>{}},storage:{session:{set:async()=>{}}},
  downloads:{search:async()=>clicked?[{id:80,state:'in_progress',filename:'item_'+content+'.mp4',startTime:new Date().toISOString()}]:[]},
  scripting:{executeScript:async({args})=>{modeCalls.push(args[2]);clicked=args[1];return [{result:clicked?'고화질':'ready'}];}}
 }});
 const result=await ctx.officialTask({id:'job',url:ep(9).url,headers:{item,content,action:'begin',since:Date.now()-50,qualityMode:'high'}},{});
 assert.equal(result.quality,'고화질');assert.deepEqual(modeCalls,['high','high']);
});
