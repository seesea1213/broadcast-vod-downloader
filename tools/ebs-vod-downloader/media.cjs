'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');
const {decodeEntities}=require('./html-text.cjs');
const BLOCK=4*1024*1024;
function safeTitle(input){
 const escape={'<':'＜','>':'＞',':':'：','"':'＂','/':'／','\\':'＼','|':'｜','?':'？','*':'＊'};
 let title=decodeEntities(input).replace(/[<>:"/\\|?*]/g,ch=>escape[ch]).replace(/[\x00-\x1f\s]+/g,' ').trim().slice(0,145).replace(/[. ]+$/g,'')||'제목 없음';
 if(/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(title))title='_'+title;
 return title;
}
function outputFolder(root,ep){
 if(ep.flat)return root;
 const name=ep.programTitle;
 let subject=ep.series||ep.title;
 if(!name)return path.join(root,safeTitle(subject));
 const prefix='['+name+']';
 if(subject.startsWith(prefix))subject=subject.slice(prefix.length).trim();
 if(name==='다큐프라임')subject=subject.replace(/^(?:EBS\s*)?다큐\s*프라임\s*[-–—:]?\s*/i,'');
 else if(subject.startsWith(name)&&/^\s*[-–—:]/.test(subject.slice(name.length)))subject=subject.slice(name.length).replace(/^\s*[-–—:]\s*/,'');
 return path.join(root,safeTitle(prefix+' '+subject));
}
function episodeFileName(ep){
 if(ep.flat)return safeTitle('[지식채널e] '+ep.title.replace(/^\[지식채널[eⓔ]\]\s*/i,''));
 return safeTitle(ep.title)+(ep.documentary?'':ep.date?' ('+ep.date.replaceAll('-','.')+')':' ['+ep.id+']');
}
async function verify(file,size,seconds){
 if((await file.stat()).size!==size)throw Error('받은 파일 크기가 일치하지 않습니다.');
 const read=async(at,n)=>{const b=Buffer.alloc(n);if((await file.read(b,0,n,at)).bytesRead!==n)throw Error('MP4 헤더가 불완전합니다.');return b;};
 async function box(at,end){
  const b=await read(at,8);let len=b.readUInt32BE(),skip=8;
  if(len===1){len=Number((await read(at+8,8)).readBigUInt64BE());skip=16;}
  if(!len)len=end-at;
  if(len<skip||at+len>end)throw Error('손상되었거나 불완전한 MP4입니다.');
  return {type:b.toString('ascii',4),begin:at+skip,end:at+len};
 }
 let ftyp=false,mdat=false,duration=0;
 for(let pos=0;pos<size;){
  const b=await box(pos,size);pos=b.end;
  if(b.type==='ftyp')ftyp=true;
  if(b.type==='mdat'&&b.end>b.begin)mdat=true;
  if(b.type!=='moov')continue;
  for(let p=b.begin;p<b.end;){
   const child=await box(p,b.end);p=child.end;
   if(child.type!=='mvhd')continue;
   const h=await read(child.begin,32);
   duration=h[0]===1?Number(h.readBigUInt64BE(24))/h.readUInt32BE(20):h.readUInt32BE(16)/h.readUInt32BE(12);
   break;
  }
 }
 if(!ftyp||!mdat||!Number.isFinite(duration)||duration<=0)throw Error('재생 가능한 MP4 본편을 확인하지 못했습니다.');
 if(seconds&&duration+Math.max(5,seconds*.02)<seconds)throw Error('방송 길이보다 영상이 짧습니다. 미리보기 여부를 확인하세요.');
 return duration;
}
async function download({video,job,fetch,signal,parallel=8,progress=()=>{}}){
 if(!/^\d+$/.test(job.id))throw Error('회차 번호 오류');
 const tmp=path.join(job.folder,'.ebs-'+job.id+'.part'),meta=tmp+'.json';
 const group=new AbortController(),stop=AbortSignal.any([signal,group.signal]);
 const open=async(start,end)=>{
  const timer=new AbortController();
  const reset=()=>{clearTimeout(timer.id);timer.id=setTimeout(()=>timer.abort(),45000);};
  reset();
  try{
   const res=await fetch(video.url,{headers:{Range:'bytes='+start+'-'+end,Referer:job.page},credentials:'include',cache:'no-store',signal:AbortSignal.any([stop,timer.signal])});
   if(![200,206].includes(res.status)){await res.body?.cancel();throw Error('영상 서버 HTTP '+res.status);}
   return {res,reset,close(){clearTimeout(timer.id);timer.abort();}};
  }catch(e){clearTimeout(timer.id);throw e;}
 };
 const probe=await open(0,0);
 let size,range,signature;
 try{
  const h=probe.res.headers;range=probe.res.status===206;
  size=Number(range?h.get('content-range')?.match(/^bytes 0-0\/(\d+)$/i)?.[1]:h.get('content-length'));
  if(!Number.isSafeInteger(size)||size<=0)throw Error('영상 파일 크기 확인 실패');
  signature=h.get('etag')||h.get('last-modified')||'';
 }finally{probe.close();}
 const unit=range?BLOCK:size,parts=Math.ceil(size/unit);
 const key=JSON.stringify([new URL(video.url).pathname,signature,size,unit]);
 let completed=new Set(),file,writes=Promise.resolve(),saved=0,started=Date.now(),base=0;
 try{
  if(range&&signature){
   try{
    const prev=JSON.parse(await fs.readFile(meta,'utf8'));
    if(key===prev.key&&(await fs.stat(tmp)).size===size){
     completed=new Set(prev.done.filter(n=>Number.isInteger(n)&&n>=0&&n<parts));
     file=await fs.open(tmp,'r+');
    }
   }catch{}
  }
  if(!file){completed.clear();await fs.rm(meta,{force:true});file=await fs.open(tmp,'w+');await file.truncate(size);}
  for(const i of completed)base+=Math.min(unit,size-i*unit);
  saved=base;
  const checkpoint=async()=>{
   await file.sync();
   await fs.writeFile(meta+'.new',JSON.stringify({key,done:[...completed]}));
   await fs.rename(meta+'.new',meta);
  };
  let next=0;
  async function part(i){
   const start=i*unit,end=Math.min(size,start+unit)-1;
   for(let attempt=0;;attempt++){
    stop.throwIfAborted();
    let req;
    try{
     req=await open(start,end);
     const {res}=req;
     if(range?(res.status!==206||res.headers.get('content-range')!=='bytes '+start+'-'+end+'/'+size):res.status!==200)throw Error('서버의 구간 응답이 일치하지 않습니다.');
     if(signature&&(res.headers.get('etag')||res.headers.get('last-modified'))!==signature)throw Error('다운로드 중 원본이 변경됐습니다.');
     let at=start;
     for await(const chunk of res.body){
      stop.throwIfAborted();req.reset();
      if(at+chunk.length>end+1)throw Error('잘못된 전송 크기');
      for(let off=0;off<chunk.length;){
       const {bytesWritten:n}=await file.write(chunk,off,chunk.length-off,at);
       if(!n)throw Error('디스크 쓰기 실패');off+=n;at+=n;
      }
      if(!range)progress(at,size,(at-base)*1000/Math.max(1,Date.now()-started),1);
     }
     if(at!==end+1)throw Error('영상 전송이 중간에 끊겼습니다.');
     break;
    }catch(e){
     if(attempt>=3||stop.aborted||/HTTP 40[13]|ENOSPC|EACCES/.test(e.message))throw e;
     await pause(600*2**attempt,undefined,{signal:stop});
    }finally{req?.close();}
   }
   completed.add(i);saved+=end-start+1;
   progress(saved,size,(saved-base)*1000/Math.max(1,Date.now()-started),count);
   if(completed.size%8===0)await (writes=writes.then(checkpoint));
  }
  const count=Math.min(parts,Math.max(1,Math.min(8,Math.floor(parallel)||1)));
  let failure;
  async function worker(){
   try{while(next<parts){const i=next++;if(!completed.has(i))await part(i);}}
   catch(e){failure??=e;group.abort();}
  }
  await Promise.all(Array.from({length:count},worker));
  await writes;
  if(failure){await checkpoint();throw failure;}
  stop.throwIfAborted();
  await file.sync();
  try{await verify(file,size,video.seconds);}catch(e){await fs.rm(meta,{force:true});throw e;}
  await file.close();file=null;stop.throwIfAborted();
  // Never overwrite an existing export, even if another program created it mid-transfer.
  try{await fs.link(tmp,job.final);}
  catch(e){
   if(!['ENOTSUP','EPERM','EXDEV','EINVAL','ENOSYS'].includes(e.code))throw e;
   await fs.copyFile(tmp,job.final,require('node:fs').constants.COPYFILE_EXCL);
  }
  await Promise.allSettled([fs.unlink(tmp),fs.unlink(meta)]);
 }finally{group.abort();await file?.close();}
}
module.exports={download,verify,episodeFileName,outputFolder};
