const {spawn}=require('node:child_process'),{StringDecoder}=require('node:string_decoder');
const {performance}=require('node:perf_hooks');
// Keep telemetry out of annual-v1.json. Only count bytes appended this run.
const rates=new WeakMap();
function recordCommit(job,bytes,now=performance.now()){
 if(!Number.isSafeInteger(bytes)||bytes<0)return;
 let points=rates.get(job);
 if(!points||bytes===0||bytes<points.at(-1).bytes){
  points=[];rates.set(job,points);
 }
 points.push({now,bytes});
 while(points.length>24||(points.length>2&&points[1].now<=now-20000))points.shift();
}
function savedRate(job,now=performance.now()){
 const points=rates.get(job);
 if(!points||now-points[0].now<1000)return null;
 const last=points.at(-1);
 if(now-last.now>=20000)return 0;
 const base=points.find(p=>p.now>=now-20000);
 if(base===last&&points.length>1){
  const prev=points.at(-2);
  return (last.bytes-prev.bytes)*1000/Math.max(1,now-prev.now);
 }
 return (last.bytes-base.bytes)*1000/Math.max(1,now-base.now);
}
function lineReader(onLine,limit=8192){
 const decoder=new StringDecoder('utf8');let pending='';
 function consume(text){
  const lines=(pending+text).split(/[\r\n]+/);pending=lines.pop().slice(-limit);
  for(const line of lines)if(line.trim())onLine(line.slice(-limit));
 }
 return {write:chunk=>consume(decoder.write(chunk)),end(){consume(decoder.end());if(pending.trim())onLine(pending);pending='';},get pendingLength(){return pending.length;}};
}
function killChild(child){
 if(!child?.pid)return;
 if(process.platform==='win32'){
  const fallback=()=>{try{child.kill('SIGKILL');}catch{}};
  const killer=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
  killer.once('error',fallback);killer.once('close',code=>{if(code!==0)fallback();});
 }
 else child.kill('SIGTERM');
}
function runProcess(executable,args,job,signal,onProgress=()=>{}){
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(Error('사용자 중단'));return;}
  let child,recent='',settled=false;
  rates.delete(job);
  const report=line=>{
   const marker=/^\[SBS_COMMIT\] (\d+)$/.exec(line.trim());
   if(marker){recordCommit(job,Number(marker[1]));onProgress();return;}
   recent=line.replace(/https?:\/\/\S+/g,'[영상 주소]').slice(-1200);job.detail=recent;onProgress();
  };
  const out=lineReader(report),err=lineReader(report),abort=()=>killChild(child);
  function done(error){if(settled)return;settled=true;rates.delete(job);signal.removeEventListener('abort',abort);error?reject(error):resolve();}
  try{child=spawn(executable,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,SBS_PREFETCH:job.prefetch===false?'0':job.prefetch==='legacy'?'1':'2',PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8'}});}catch(e){done(e);return;}
  child.stdout.on('data',out.write);child.stderr.on('data',err.write);
  child.stdout.once('end',()=>out.end());child.stderr.once('end',()=>err.end());
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  child.once('error',done);
  child.once('close',code=>done(code===0&&!signal.aborted?null:Error(signal.aborted?'사용자 중단':recent||`다운로드 종료 코드 ${code}`)));
 });
}
module.exports={lineReader,runProcess,recordCommit,savedRate};
