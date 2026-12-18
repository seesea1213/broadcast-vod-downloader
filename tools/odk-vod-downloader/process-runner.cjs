const {spawn}=require('node:child_process'),{StringDecoder}=require('node:string_decoder');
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
  const report=line=>{recent=line.replace(/https?:\/\/\S+/g,'[영상 주소]').slice(-1200);job.detail=recent;onProgress();};
  const out=lineReader(report),err=lineReader(report),abort=()=>killChild(child);
  function done(error){if(settled)return;settled=true;signal.removeEventListener('abort',abort);error?reject(error):resolve();}
  try{child=spawn(executable,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8'}});}catch(e){done(e);return;}
  child.stdout.on('data',out.write);child.stderr.on('data',err.write);
  child.stdout.once('end',()=>out.end());child.stderr.once('end',()=>err.end());
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  child.once('error',done);
  child.once('close',code=>done(code===0&&!signal.aborted?null:Error(signal.aborted?'사용자 중단':recent||`다운로드 종료 코드 ${code}`)));
 });
}
module.exports={lineReader,runProcess};
