'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {download}=require('./media.cjs');
const BLOCK=4*1024*1024;
function fixture(t,size,range=true,latency=0){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ebs-ranges-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const job={id:'7',folder,final:path.join(folder,'test.mp4'),page:'https://example.ebs.co.kr/'};
 const video={url:'https://example.ebs.co.kr/test.mp4',seconds:60};
 // Synthetic MP4 boxes for the header checks. No external fetch or playable content.
 const first=Buffer.alloc(Math.min(BLOCK,size)),zeros=Buffer.alloc(first.length);
 for(const [at,len,tag] of [[0,16,'ftyp'],[16,48,'moov'],[24,40,'mvhd'],[64,size-64,'mdat']]){
  first.writeUInt32BE(len,at);first.write(tag,at+4);
 }
 first.writeUInt32BE(1000,44);first.writeUInt32BE(60000,48);
 const stats={peak:0,active:0,starts:[]};
 async function fetch(url,{headers}){
  const [start,end]=headers.Range.slice(6).split('-').map(Number);
  if(!range)return new Response(first,{status:200,headers:{'content-length':String(size)}});
  if(end>0){
   stats.starts.push(start);
   stats.peak=Math.max(stats.peak,++stats.active);await delay(latency);stats.active--;
  }
  const data=(start?zeros:first).subarray(0,end-start+1);
  const body=new ReadableStream({start(ctrl){ctrl.enqueue(data);ctrl.close();}});
  return new Response(body,{status:206,headers:{etag:'fixture','content-range':'bytes '+start+'-'+end+'/'+size}});
 }
 return {stats,job,video,fetch,signal:new AbortController().signal};
}
test('server without byte ranges uses a single connection',async t=>{
 const f=fixture(t,512,false);let count;
 await download({...f,parallel:16,progress:(n,size,rate,c)=>{count=c;}});
 assert.equal(count,1);assert.equal(fs.statSync(f.job.final).size,512);
});
test('do not overwrite a destination created by another process',async t=>{
 const f=fixture(t,512);
 fs.writeFileSync(f.job.final,'original');
 await assert.rejects(download(f),{code:'EEXIST'});
 assert.equal(fs.readFileSync(f.job.final,'utf8'),'original');
});
test('resume finished blocks only, including a short final block',async t=>{
 const f=fixture(t,BLOCK*2+101),controller=new AbortController();
 await assert.rejects(download({...f,parallel:1,signal:controller.signal,progress:()=>controller.abort()}));
 assert.deepEqual(f.stats.starts,[0]);
 f.stats.starts=[];await download({...f,parallel:16});
 assert.deepEqual(f.stats.starts,[BLOCK,2*BLOCK]);
 assert.deepEqual(fs.readdirSync(f.job.folder),['test.mp4']);
});
test('16 request limit with 4 MiB blocks, offline timing', {skip:process.env.EBS_SPEED_TEST!=='1'},async t=>{
 for(const parallel of [8,16,32]){
  const f=fixture(t,16*BLOCK,true,150),start=performance.now();
  await download({...f,parallel});
  const elapsed=performance.now()-start;
  assert.equal(f.stats.peak,Math.min(parallel,16));assert.equal(f.stats.starts.length,16);
  t.diagnostic('64 MiB / peak '+f.stats.peak+' / '+elapsed.toFixed(0)+' ms');
 }
});
