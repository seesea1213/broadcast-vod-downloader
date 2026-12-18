'use strict';
const fs=require('node:fs'),path=require('node:path');
const media=require('./media.cjs');

const idOrder=new Intl.Collator("en",{numeric:true});
function validDate(date){
 if(!/^\d{4}-\d\d-\d\d$/.test(date))return false;
 const d=new Date(date);
 return Number.isFinite(+d)&&d.toISOString().slice(0,10)===date;
}
function sortRows(rows){
 const index=new Map();
 for(const ep of rows){
  if(index.has(ep.id))continue;
  const date=String(ep.date||'').replaceAll('.','-');
  const valid=validDate(date);
  index.set(ep.id,{...ep,date,year:valid?date.slice(0,4):'날짜 미상',
    reason:!valid?'방송일 확인 필요':!/^\d+$/.test(ep.id)?'회차 번호 확인 필요':''});
 }
 return [...index.values()].sort((a,b)=>(Number(a.year)||9999)-(Number(b.year)||9999)||a.date.localeCompare(b.date)||idOrder.compare(a.id,b.id));
}
function rootPath(program,s){
 return program?(s.programFolders[program.id]||(s.folder?path.join(s.folder,media.safeTitle(program.title)):'')):s.folder;
}
function present(file){
 if(!file)return false;
 const st=fs.statSync(file,{throwIfNoEntry:false});
 return Boolean(st?.isFile()&&st.size>0);
}
function plan(ep,program,root,names){
 if(!root||ep.reason||!validDate(ep.date)||ep.year!==ep.date.slice(0,4)||!/^\d+$/.test(ep.id))return null;
 const folder=path.join(root,ep.year);
 const base=ep.date+' '+media.safeTitle(ep.title);
 const key=path.join(folder,base).toLowerCase();
 names[key]??=ep.id;
 const final=path.join(folder,base+(names[key]!==ep.id?' ['+ep.id+']':'')+'.mp4');
 return {...ep,programId:program.id,programTitle:program.title,root,folder,final,status:'대기',detail:''};
}
function posted(local=process.env.LOCALAPPDATA){
  const ids=new Set();
  if(!local)return ids;
  const dir=path.join(local,'EBS Year Uploader','registrations');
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

// Keep only the fields the uploader needs when the visible queue is cleared.
function remember(job,s){
 if(job.status!=='완료'||job.final!==s.completed[job.id])return;
 const {id,programId,programTitle,date,final,status}=job;
 s.history??={};
 s.history[id]={id,programId,programTitle,date,final,status};
}
function markSaved(episodes,program,s,ids=posted()){
 if(!program)return;
 const root=rootPath(program,s);
 // Reserve colliding names only for the preview. Persist them at enqueue time.
 const names={...s.names};
 for(const ep of episodes){
  const target=plan(ep,program,root,names);
  ep.saved=ids.has(ep.id)?'게시 완료':present(s.completed[ep.id])||present(target?.final)?'저장 완료':'';
 }
}
function resume(rows,s,ids=posted()){
 let count=0;
 for(const j of rows){
  if(!['중단','실패'].includes(j.status))continue;
  if(ids.has(j.id)){
   j.status='완료';j.detail='게시 완료';delete j.yearHeld;continue;
  }
  if(present(j.final)||present(s.completed[j.id])){
   j.status='완료';j.detail='기존 파일 확인';delete j.yearHeld;
   continue;
  }
  if(fs.existsSync(j.final)){
   j.status='실패';j.detail='같은 이름의 빈 파일이나 폴더를 확인하세요. '+j.final;
   delete j.yearHeld;continue;
  }
  Object.assign(j,{status:'대기',detail:'',cancelRequested:false,stopAfterCurrent:false});
  delete j.yearHeld;delete j.quality;count++;
 }
 return count;
}
function enqueue(jobs,episodes,program,s,ids,published=posted()){
 const wanted=new Set(ids),byId=new Map(jobs.map(j=>[j.id,j]));
 const root=rootPath(program,s),names={...s.names};
 let added=0,skipped=0;
 for(const ep of episodes){
  const j=plan(ep,program,root,names);
  if(!wanted.has(ep.id))continue;
  const old=byId.get(ep.id);
  if(!j||published.has(ep.id)||present(s.completed[ep.id])||present(j.final)){skipped++;continue;}
  if(old){
   if(old.programId===program.id&&resume([old],s,published))added++;else skipped++;
  }else{
   jobs.push(j);byId.set(j.id,j);
   if(fs.existsSync(j.final)){
    j.status='실패';j.detail='같은 이름의 빈 파일이나 폴더를 확인하세요. '+j.final;
    skipped++;
   }else added++;
  }
 }
 if(added)s.names=names;
 return {added,skipped};
}
function restore(rows){
 return rows.map(j=>{
  const status=['대기','주소 확인','다운로드'].includes(j.status)?'중단':j.status;
  return {...j,status,detail:status!==j.status?'다시 시작하려면 재개하세요.':j.detail,cancelRequested:false,stopAfterCurrent:false};
 });
}
module.exports={posted,remember,validDate,sortRows,rootPath,present,plan,markSaved,resume,enqueue,restore};
