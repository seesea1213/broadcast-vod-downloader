'use strict';
const fs=require('node:fs'),path=require('node:path');
const core=require('./core.cjs'),{paths,cleanupWorkspace}=require('./workspace.cjs');
const {cleanupEpisodeTemps}=require('./temp-files.cjs');
const running=['주소 확인','다운로드','재시도'];
const paused=j=>['중단','실패'].includes(j.status);
const byNumber=new Intl.Collator('ko',{numeric:true});
function dateOf(value){
  const s=String(value||'').slice(0,10).replaceAll('.','-');
  return /^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s)?s:'';
}
function order(a,b){
  return (a.date||'9999').localeCompare(b.date||'9999')||byNumber.compare(String(a.number),String(b.number))||byNumber.compare(a.id,b.id);
}
function root(program,settings){
  if(!program)return settings.folder;
  return settings.programFolders[program.id]||path.join(settings.folder,core.cleanName(program.title).slice(0,65));
}
function present(file){
  if(!file)return false;
  try{const stat=fs.lstatSync(file);return stat.isFile()&&stat.size>0;}
  catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')return false;throw e;}
}
function posted(local=process.env.LOCALAPPDATA){
  const ids=new Set();
  if(!local)return ids;
  const dir=path.join(local,'SBS Year Uploader','registrations');
  if(!fs.existsSync(dir))return ids;
  for(const name of fs.readdirSync(dir)){
    if(!/^[a-f0-9]{64}$/.test(name))continue;
    const file=path.join(dir,name,'record.json');
    if(!fs.existsSync(file))continue;
    const r=JSON.parse(fs.readFileSync(file,'utf8'));
    if(r.state==='done'&&r.postId&&r.archiveId)for(const id of r.episodeIds||[])ids.add(String(id));
  }
  return ids;
}
function catalogue(episodes,program,settings,ids=posted()){
  return episodes.map(e=>{
    const date=dateOf(e.date);
    return {...e,id:String(e.id),date,year:date.slice(0,4)||'날짜 미상',programId:program.id,programTitle:program.title,slug:program.slug,
      reason:!date?'방송일 확인 필요':!/^\d+$/.test(e.id)?'회차 번호 확인 필요':'',
      saved:ids.has(String(e.id))?'게시 완료':present(settings.completed[e.id])?'저장 완료':''};
  }).sort(order);
}
function restore(jobs){
  return jobs.map(j=>{
    let status=running.includes(j.status)||j.status==='대기'?'중단':j.status;
    if(status==='실패'&&core.stoppedDetail(j.detail))status='건너뜀';
    return {...j,status,cancelRequested:false,stopAfterCurrent:false};
  });
}
function destination(ep,program,settings){
  const folder=path.join(root(program,settings),ep.year);
  const base=core.episodeFileName(ep),key=path.join(folder,base).toLowerCase();
  const prior=settings.names[key];
  if(!prior)settings.names[key]=ep.id;
  const name=base+(prior&&prior!==ep.id?' ['+ep.id+']':'')+'.mp4';
  const old=settings.programFolders[program.id]||settings.folder;
  // An older app might still have a matching native checkpoint at the flat destination.
  const legacy=paths(old,ep.id);
  const workFolder=fs.existsSync(legacy.directory)||fs.existsSync(legacy.working.replace(legacy.directory,old)+'.ytdl')?old:folder;
  return {folder,final:path.join(folder,name),workFolder};
}
function eligible(job,settings,ids){
  if(ids.has(job.id)||present(settings.completed[job.id])||present(job.final)){
    delete job.yearHeld;
    job.status='완료';job.detail=ids.has(job.id)?'게시 완료':'기존 파일 유지';return false;
  }
  delete job.yearHeld;
  Object.assign(job,{status:'대기',cancelRequested:false,stopAfterCurrent:false,detail:''});
  return true;
}
function queueSelected(state,settings,selected,ids=posted()){
  const chosen=new Set(selected),previous=new Map(state.jobs.map(j=>[j.id,j]));
  let count=0;
  for(const ep of state.episodes){
    if(!chosen.has(ep.id)||ep.reason||!ep.free||!dateOf(ep.date)||!/^\d+$/.test(ep.id))continue;
    if(ids.has(ep.id)||present(settings.completed[ep.id])){ep.saved=ids.has(ep.id)?'게시 완료':'저장 완료';continue;}
    const old=previous.get(ep.id);
    if(old){
      if(paused(old)&&old.programId===state.program.id&&eligible(old,settings,ids))count++;
      continue;
    }
    const job={...ep,...destination(ep,state.program,settings)};
    if(!eligible(job,settings,ids)){ep.saved='기존 파일';continue;}
    state.jobs.push(job);previous.set(job.id,job);count++;
  }
  // Keep the slot order across different shows while sorting each show's waiting rows.
  const slots=[];
  state.jobs.forEach((j,i)=>{if(j.programId===state.program.id&&j.status==='대기')slots.push(i);});
  slots.map(i=>state.jobs[i]).sort(order).forEach((j,i)=>{state.jobs[slots[i]]=j;});
  return count;
}
function resume(jobs,settings,programId,year,ids=posted()){
  if(year!==undefined&&!/^\d{4}$/.test(year))throw Error('방송 연도를 확인하세요.');
  let count=0;
  for(const j of jobs){
    if(j.programId===programId&&(!year||year===j.year)&&paused(j)&&eligible(j,settings,ids))count++;
  }
  return count;
}
function retrySkipped(job,settings,ids=posted()){
  if(!job||job.status!=='건너뜀'||!core.stoppedDetail(job.detail))return false;
  return eligible(job,settings,ids);
}
function transient(e){
  return /NETWORK_FAILED|ECONNRESET|ETIMEDOUT|ERR_NETWORK|connection (?:reset|aborted|refused)|timed? ?out|temporary failure|응답 대기 시간 초과|HTTP Error (?:50[0234]|408)|fragment \d+ not found/i.test(e.message)
    && !/403|forbidden|로그인|지역 제한|이용권|미리보기|중단|공간 부족/i.test(e.message);
}
async function cleanup(job){
  const folder=job.workFolder||job.folder;
  try{await cleanupWorkspace(folder,job.id);}catch(e){if(e.code!=='ENOENT')throw e;}
  const result=await cleanupEpisodeTemps(folder,job.id);
  if(result.failed)throw Error('회차 임시 파일 정리를 완료하지 못했습니다.');
}
module.exports={catalogue,root,posted,restore,queueSelected,resume,retrySkipped,transient,cleanup,running,paused,order,present};
