const fs=require('node:fs'), path=require('node:path'), {execFile}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {randomUUID}=require('node:crypto');
const core=require('./core.cjs');
const compare=new Intl.Collator('ko',{numeric:true});
const running=['주소 확인','다운로드','파일 검사','정리 중'];
function validDate(s){
  if(!/^\d{4}-\d\d-\d\d$/.test(s))return false;
  const d=new Date(s);
  return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s;
}
function sortRows(rows){
  const unique=new Map();
  for(const ep of rows){
    if(unique.has(ep.id))continue;
    const year=validDate(ep.date)?ep.date.slice(0,4):'날짜 미상';
    const reason=year==='날짜 미상'?'방송일 확인 필요':!(/^\d{10,24}$/).test(ep.id)?'회차 ID 확인 필요':
      ep.preview?'미리보기':!/^[1-9]\d{0,14}$/.test(ep.downId)?'공식 다운로드 미제공':'';
    unique.set(ep.id,{...ep,year,reason});
  }
  return [...unique.values()].sort((a,b)=>a.year.localeCompare(b.year,'ko')||a.date.localeCompare(b.date)||
    compare.compare(a.number,b.number)||a.id.localeCompare(b.id));
}
function short(text,n){
  const clean=core.cleanName(text);
  return core.cleanName(clean.slice(0,n).replace(/[\uD800-\uDBFF]$/,''));
}
function rootPath(program,settings){
  return settings.programFolders[program.id]||(settings.folder?path.join(settings.folder,short(program.title,55)):'');
}
// Read small MBC publication records, never the shared archive or video data.
function publishedEpisodes(local=process.env.LOCALAPPDATA){
  const ids=new Set();
  if(!local)return ids;
  const root=path.join(local,'MBC Year Uploader','registrations');
  let folders;
  try{folders=fs.readdirSync(root);}catch(e){if(e.code==='ENOENT')return ids;throw e;}
  for(const dir of folders){
    if(!/^[a-f0-9]{64}$/.test(dir))continue;
    try{
      const record=JSON.parse(fs.readFileSync(path.join(root,dir,'record.json'),'utf8'));
      if(record.state==='done'&&record.postId&&record.archiveId&&Array.isArray(record.episodeIds)){
        for(const id of record.episodeIds)if(typeof id==='string'&&/^\d{10,24}$/.test(id))ids.add(id);
      }
    }catch(e){if(e.code!=='ENOENT')throw Error('MBC 업로더 게시 기록을 읽을 수 없습니다. 잠시 후 다시 시도하세요.');}
  }
  return ids;
}
function present(file){
  try{return !!file&&fs.statSync(file).isFile()&&fs.statSync(file).size>0;}catch{return false;}
}
function planJob(ep,program,folder,settings){
  if(!folder||ep.reason||!validDate(ep.date)||ep.year!==ep.date.slice(0,4)||!/^\d{10,24}$/.test(ep.id))return null;
  const dir=path.join(folder,ep.year),base=ep.date+' '+short(ep.title,105);
  const key=dir.toLowerCase()+'|'+base.toLowerCase();
  const prior=settings.names[key];
  if(!prior)settings.names[key]=ep.id;
  const final=path.join(dir,base+(prior&&prior!==ep.id?' ['+ep.id+']':'')+'.mp4');
  if(present(settings.completed[ep.id])||present(final))return null;
  return {...ep,programTitle:program.title,programId:program.id,folder,final,status:'대기',detail:''};
}
function resumeJobs(jobs,programId,{year,ids,published}){
  if(year!==undefined&&!/^\d{4}$/.test(year))throw Error('방송 연도를 확인하세요.');
  let resumed=0;
  for(const job of jobs){
    if(job.programId!==programId||!['중단','확인 필요'].includes(job.status))continue;
    if(year!==undefined&&job.year!==year||ids&&!ids.has(job.id)||published.has(job.id))continue;
    // Keep Opera's transfer identity and the original destination on the same job.
    delete job.yearHeld;
    Object.assign(job,{status:'대기',detail:'',cancelRequested:false,stopAfterCurrent:false});
    resumed++;
  }
  return resumed;
}
function queueSelection(jobs,episodes,program,ids,folder,settings,published){
  const selected=new Set(ids),previous=new Set(jobs.map(j=>j.id)),added=[],resumeIds=new Set();
  for(const ep of episodes){
    if(!selected.has(ep.id)||published.has(ep.id))continue;
    if(previous.has(ep.id)){resumeIds.add(ep.id);continue;}
    if(ep.saved)continue;
    const job=planJob(ep,program,folder,settings);
    if(job){added.push(job);previous.add(job.id);}
  }
  const resumed=resumeJobs(jobs,program.id,{ids:resumeIds,published});
  jobs.push(...added);
  return {added:added.length,resumed};
}
function saveJSON(file,value){
  const tmp=file+'.new';
  fs.writeFileSync(tmp,JSON.stringify(value),{encoding:'utf8',flush:true});
  fs.renameSync(tmp,file);
}
function seconds(value){
  const a=String(value||'').match(/^(\d+):(\d\d):(\d\d)(?:\.(\d+))?$/);
  return a?Number(a[1])*3600+Number(a[2])*60+Number(a[3])+Number('0.'+(a[4]||0)):0;
}
function probe(ff,file,expected,signal){
  return new Promise((resolve,reject)=>{
    execFile(ff,['-hide_banner','-nostdin','-xerror','-sseof','-4','-i',file,'-t','3','-map','0:v:0','-map','0:a:0','-f','null','-'],
      {windowsHide:true,timeout:90000,signal,maxBuffer:256*1024},(err,out,log)=>{
        const duration=seconds(log.match(/Duration: ([\d:.]+)/)?.[1]);
        const dimensions=log.match(/Video: [^\r\n]*?\b(\d{3,5})x(\d{3,5})\b/);
        if(err||!duration||!dimensions||!/Audio: /.test(log)||!/\bframe=\s*[1-9]/.test(log))
          return reject(Error('영상·음성 또는 끝부분을 확인하지 못했습니다. 원본을 유지합니다.'));
        if(seconds(expected)>0&&duration<seconds(expected)*0.9)
          return reject(Error('목록의 재생 시간보다 10% 이상 짧습니다. 원본을 확인하세요.'));
        resolve(dimensions[1]+'×'+dimensions[2]+' · '+Math.floor(duration/60)+'분 '+Math.floor(duration%60)+'초');
      });
  });
}
function verifyTransfer(job,t){
  const source=t?.filename;
  if(t?.state!=='complete'||t.id!==job.downloadId||!source||!path.isAbsolute(source)||
     !/^\d{10,24}$/.test(job.id)||!new RegExp('(?:^|_)'+job.id+'(?:_|[. (])').test(path.basename(source))||
     !/\.mp4$/i.test(source))throw Error('완료된 파일과 회차 ID가 일치하지 않습니다.');
  const st=fs.lstatSync(source);
  if(!st.isFile()||!st.size||st.size!==t.bytes||(t.total>0&&st.size!==t.total))throw Error('파일 크기를 확인할 수 없습니다.');
  return st;
}
function enough(dir,minimum){
  const stat=fs.statfsSync(dir);
  if(stat.bavail*stat.bsize<minimum)throw Error('저장 공간이 부족합니다. 공간을 확보한 뒤 재개하세요.');
}
// Publish only a finished file. Do not replace an existing destination.
async function place(job,t,downloads,signal){
  const source=t.filename, target=job.final, stat=verifyTransfer(job,t);
  const dir=path.dirname(target);
  await fs.promises.mkdir(dir,{recursive:true});
  if(fs.existsSync(target))throw Error('같은 이름의 파일이 있어 원본을 보존했습니다.');
  let staged;
  try{
    signal?.throwIfAborted();
    if(fs.statSync(dir).dev!==stat.dev){
      enough(dir,stat.size+128*1024*1024);
      staged=path.join(job.folder,'.mbc-'+randomUUID()+'.tmp');
      await fs.promises.copyFile(source,staged,fs.constants.COPYFILE_EXCL);
      if(fs.statSync(staged).size!==stat.size)throw Error('복사 크기가 일치하지 않습니다.');
    }
    signal?.throwIfAborted();
    await fs.promises.link(staged||source,target);
    if(fs.statSync(target).size!==stat.size)throw Error('저장 크기가 일치하지 않습니다.');
    // Only move the newly created exact file from the expected Opera folder.
    if(path.resolve(path.dirname(source)).toLowerCase()===path.resolve(downloads).toLowerCase()){
      const now=fs.lstatSync(source);
      if(stat.ino===now.ino&&stat.size===now.size&&stat.mtimeMs===now.mtimeMs){
        try{await fs.promises.unlink(source);return '';}catch{}
      }
    }
    return '원본도 유지됨';
  }finally{if(staged)await fs.promises.unlink(staged).catch(()=>{});}
}
function restore(jobs){
  return jobs.map(job=>{
    if(job.status==='건너뜀'&&job.detail==='초고화질 미제공')
      return {...job,status:'중단',detail:'고화질로 재개 가능',since:undefined,downloadId:undefined,cancelRequested:false,stopAfterCurrent:false};
    return {...job,status:running.includes(job.status)||job.status==='대기'?'중단':job.status,cancelRequested:false,stopAfterCurrent:false};
  });
}
function progress(t){
  const mb=b=>(b/1048576).toFixed(0)+' MB';
  return t.total>0?Math.floor(t.bytes*100/t.total)+'% · '+mb(t.bytes)+' / '+mb(t.total):mb(t.bytes);
}
const qualityModes={auto:'초고화질 우선 · 없으면 고화질',ultra:'초고화질만',high:'고화질만'};
function selectQuality(settings,jobs,mode){
  if(typeof mode!=='string'||!Object.hasOwn(qualityModes,mode))throw Error('화질을 선택하세요.');
  settings.qualityMode=mode;
  for(const j of jobs){
    if(j.status==='건너뜀'&&j.missingMode&&j.missingMode!==mode){
      j.status='중단';j.detail='화질 변경 · 재개 가능';delete j.missingMode;
    }
  }
}
async function runOfficial(job,{bridge,signal,save,change,ff,downloads,qualityMode='auto',verify=probe,publish=place,sleep=delay}){
  const ask=action=>bridge.officialTask(job,action,signal);
  const begin=async()=>{
    if(!Object.hasOwn(qualityModes,qualityMode))throw Error('화질을 선택하세요.');
    if(qualityMode!=='auto'&&!bridge.qualitySelection)throw Error('MBC Opera 확장 0.2.1을 연결하세요.');
    job.qualityMode=qualityMode;delete job.quality;
    job.since=Date.now();delete job.downloadId;
    job.detail='공식 창에서 화질 확인 중 · '+qualityModes[qualityMode];save();change();
    return ask('begin');
  };
  fs.mkdirSync(job.folder,{recursive:true});
  if(present(job.final)){job.status='건너뜀';job.detail='기존 파일 유지';return;}
  if(!job.since){
    const estimate=Math.max(512*1024*1024,Math.ceil(seconds(job.duration)*700000));
    enough(job.folder,estimate);
    if(fs.existsSync(downloads))enough(downloads,estimate);
  }
  let t=job.since?await ask('check'):await begin();
  if(t.state==='absent'){
    if(job.downloadId!=null)throw Error('기존 전송을 찾지 못했습니다. Opera 목록을 확인하세요.');
    if(Date.now()-job.since<60000)throw Error('이전 요청 확인 중입니다. 1분 뒤 재개하세요.');
    t=await begin();
  }
  if(t.state==='missing'){
    job.status='건너뜀';
    if(qualityMode==='auto')job.detail='초고화질과 고화질 모두 미제공';
    else {delete job.since;delete job.downloadId;job.missingMode=qualityMode;job.detail=(qualityMode==='high'?'고화질':'초고화질')+' 선택 · 해당 화질 미제공';}
    return;
  }
  if(!Number.isSafeInteger(t.id))throw Error('Opera 다운로드 번호를 확인하지 못했습니다.');
  job.downloadId=t.id;job.quality=t.quality||job.quality||'공식 다운로드';job.status='다운로드';save();
  if(t.paused)t=await ask('resume');
  while(t.state==='in_progress'){
    if(t.paused)throw Error('Opera에서 일시 중지됨');
    job.detail=job.quality+' · '+progress(t);change();
    await sleep(1600,undefined,{signal});
    t=await ask('check');
  }
  if(t.state==='interrupted'){
    delete job.since;delete job.downloadId;
    throw Error('Opera 전송 중단 · '+(t.error||'오류 내용을 확인하세요.'));
  }
  verifyTransfer(job,t);
  job.status='파일 검사';job.detail='영상·음성 및 재생 길이 확인 중';change();
  const quality=await verify(ff,t.filename,job.duration,signal);
  job.status='정리 중';job.detail=quality;change();
  const extra=await publish(job,t,downloads,signal);
  job.status='완료';job.detail=[job.quality,quality,extra].filter(Boolean).join(' · ');
}
module.exports={qualityModes,selectQuality,sortRows,rootPath,planJob,present,publishedEpisodes,resumeJobs,queueSelection,saveJSON,probe,verifyTransfer,place,restore,runOfficial,running};
