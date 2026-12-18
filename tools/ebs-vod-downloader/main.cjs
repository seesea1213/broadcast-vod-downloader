'use strict';
const {app,BrowserWindow,session,ipcMain,dialog,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const {spawn}=require('node:child_process');
const {OperaBridge,pageURL}=require('./bridge.cjs');
const api=require('./api.cjs'),media=require('./media.cjs');
const annual=require('./annual.cjs');
let quitting=false;
const {ProgrammeQueue}=require('./queue.cjs');
const {createStatePublisher}=require('./state-updates.cjs');
app.setName('EBS 다큐·기행 다운로더');
const single=app.requestSingleInstanceLock();
if(!single)app.quit();
let win,bridge,settings,settingsFile,listAbort,queue,stopping=false;
const running=new Map(),cache=new Map();
const state={url:api.homes[0],catalog:require('./catalog.json'),program:null,episodes:[],jobs:[],revision:0,listing:false,
 message:'방송을 고른 뒤 최근 회차 또는 전체 회차를 누르세요.'};
const fetchEBS=(url,opts)=>session.fromPartition('persist:ebs-catalog').fetch(url,{...opts,credentials:'omit'});
// Only pass the player-issued signed MP4 URL to the transport. Login stays in the browser.
async function fetchMedia(url,opts){
 for(let hops=0;hops<5;hops++){
  const u=api.ebsURL(url);
  const res=await fetch(u,{...opts,redirect:'manual',credentials:'omit'});
  if(![301,302,303,307,308].includes(res.status))return res;
  await res.body?.cancel();
  if(!res.headers.get('location'))throw Error('영상 이동 경로 없음');
  url=new URL(res.headers.get('location'),u).href;
 }
 throw Error('영상 이동 횟수 초과');
}
const speeds=new Map();
function save(){
 const saved={...settings,program:state.program,episodes:state.episodes,jobs:state.jobs};
 fs.writeFileSync(settingsFile+'.new',JSON.stringify(saved),'utf8');
 fs.renameSync(settingsFile+'.new',settingsFile);
}
function persist(){
 try{save();}catch(e){state.message='작업 기록 저장 실패 · '+e.message;}
 send();
}
function updateList(){
 annual.markSaved(state.episodes,state.program,settings);state.revision++;
}
let jobRevision=0;
function jobsChanged(){jobRevision++;send();}
function snapshot(withList=true,withJobs=true){
 const {episodes,catalog,jobs,...rest}=state;
 const display=j=>({id:j.id,programId:j.programId,programTitle:j.programTitle,title:j.title,date:j.date,year:j.year,
  status:j.status==='중단'&&j.yearHeld?'보류':j.status,stopAfterCurrent:j.stopAfterCurrent,detail:j.detail});
 return {...rest,...(withJobs?{jobs:jobs.map(display)}:{}),live:[...queue.tasks.keys()].map(display),
  ...(withList?{episodes,catalog}:{}),connected:bridge.connected,ready:bridge.connected,
  folder:annual.rootPath(state.program,settings),parallel:settings.parallelPrograms,
  parallelEpisodes:settings.parallelEpisodes,concurrent:settings.concurrent,active:queue.running,
  transferring:speeds.size,savedBps:[...speeds.values()].reduce((a,b)=>a+b,0)};
}
let last=-1,lastJobs=-1;
const publisher=createStatePublisher(()=>{
 if(win&&!win.isDestroyed()){
  win.webContents.send('ebs:state',snapshot(last!==state.revision,lastJobs!==jobRevision));
  last=state.revision;lastJobs=jobRevision;
 }
});
function send(){publisher.notify();}
function operaPath() {
  return [settings.opera,path.join(process.env.LOCALAPPDATA||'','Programs/Opera/opera.exe'),path.join(process.env.LOCALAPPDATA||'','Programs/Opera/launcher.exe'),path.join(process.env.ProgramFiles||'C:/Program Files','Opera/opera.exe'),path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Opera/opera.exe')].find(p=>p && fs.existsSync(p));
}
async function openOpera(target=state.url,extensions=false) {
  let exe=operaPath();
  if(!exe){const r=await dialog.showOpenDialog(win,{title:'Opera의 opera.exe 또는 launcher.exe를 선택해주세요.',properties:['openFile'],filters:[{name:'Opera',extensions:['exe']}]});if(r.canceled)return;exe=r.filePaths[0];settings.opera=exe;save();}
  const u=pageURL(target);
  const url=extensions?'opera://extensions':bridge.connectionURL(u.href);
  await new Promise((resolve,reject)=>{const p=spawn(exe,[url],{detached:true,stdio:'ignore',windowsHide:false});p.once('error',reject);p.once('spawn',()=>{p.unref();resolve();});});
}
async function navigate(input){
 const target=pageURL(input).href;
 await openOpera(target);
 state.url=target;state.message='Opera에서 EBS 페이지와 연결 상태를 확인하세요.';send();
}
async function loadList(id,all){
 const p=id?state.catalog.find(x=>x.id===id):api.resolveProgram(await bridge.request("page"),state.catalog);
 if(!p)throw Error('프로그램을 선택하세요.');
 listAbort?.abort();
 const controller=listAbort=new AbortController();
 state.listing=true;state.message=p.title+' 목록을 읽고 있습니다.';send();
 try{
  const result=await api.list(p,fetchEBS,{all,signal:controller.signal,cache,onProgress:(done,total,count)=>{
   if(controller===listAbort){state.message=p.title+' · '+done+'/'+total+'페이지 · '+count+'편 조회 중';send();}
  }});
  if(controller!==listAbort)return;
  if(!result.rows.length)throw Error('조회된 회차가 없습니다. 프로그램과 연결을 확인하세요.');
  state.program=p;state.episodes=annual.sortRows(result.rows);updateList();save();
  const {missing,total,more,rows}=result;
  state.message=p.title+' · '+rows.length+'편'+(total?' / 총 '+total+'편':'')+(more?' · 최근 목록':'')+
   (missing.length?' · 누락 '+missing.length+'곳 ('+missing.slice(0,3).join(', ')+'). 다시 조회하세요.':!more&&total&&total!==rows.length?' · EBS 표시 수와 차이가 있습니다.':' · 조회 완료');
 }catch(e){if(controller===listAbort)state.message=controller.signal.aborted?'목록 조회를 중단했습니다.':e.message;}
 finally{if(controller===listAbort){listAbort=null;state.listing=false;send();}}
}
async function videoFor(ep,signal){return api.parseVideo(await bridge.request('video',ep.page,signal),ep);}
async function processJob(job){
 const c=new AbortController();running.set(job,c);
 try{
  if(stopping||job.cancelRequested){job.status='중단';return;}
  if(annual.posted().has(job.id)){job.status='완료';job.detail='게시 완료';return;}
  if(annual.present(job.final)||annual.present(settings.completed[job.id])){
   job.status='완료';job.detail='기존 파일 확인';return;
  }
  if(!bridge.connected){
   queue.pauseGroup(job.programId);
   job.status='중단';job.detail='Opera 연결이 끊겨 대기 중인 회차도 중단했습니다. 다시 연결한 뒤 재개하세요.';
   return;
  }
  const video=await videoFor(job,c.signal);
  c.signal.throwIfAborted();
  await fs.promises.mkdir(job.folder,{recursive:true});
  c.signal.throwIfAborted();
  job.status='다운로드';job.quality=video.quality;job.detail='본편 확인 완료 · 전송 시작';speeds.set(job,0);jobsChanged();
  let recent=0;
  try{await media.download({job,video,fetch:fetchMedia,parallel:settings.concurrent,signal:c.signal,progress:(n,size,speed,count)=>{
   if(Date.now()-recent<450&&n!==size)return;recent=Date.now();speeds.set(job,speed);
   job.detail=(100*n/size).toFixed(1)+'% · '+(speed/1048576).toFixed(1)+' MB/s · '+count+'개 연결';send();
  }});}catch(e){
   if(/HTTP 40[13]/.test(e.message))throw Error(e.message+' · Opera에서 주소 확인은 성공했지만 영상 서버가 PC 직접 연결을 거부했습니다.');
   throw e;
  }
  job.status='완료';job.detail=job.final;
  settings.completed[job.id]=job.final;annual.remember(job,settings);
  try{save();}catch{job.detail+=' · 완료 기록 저장 실패';}
 }catch(e){
  if(e.code==='ENOSPC')queue.pauseGroup(job.programId);
  job.status=c.signal.aborted||job.cancelRequested?'중단':'실패';
  job.detail=job.status==='중단'?'사용자 중단':e.message.replace(/https?:\/\/\S+/g,'[EBS]');
 }finally{running.delete(job);speeds.delete(job);jobsChanged();}
}
function stopWork(){if(!queue.running)return;stopping=true;queue.stop();for(const c of running.values())c.abort();jobRevision++;persist();}
function register(){
 const handle=(name,fn)=>ipcMain.handle('ebs:'+name,async(e,...args)=>{
  if(e.sender!==win.webContents)return;
  try{return await fn(...args);}catch(err){return {error:err.message};}
 });
 handle('state',()=>snapshot());
 handle('navigate',navigate);
 handle('extensions',()=>openOpera(state.url,true));
 handle('extensionFolder',()=>{const folder=path.join(path.dirname(process.execPath),'opera-extension');return shell.openPath(fs.existsSync(folder)?folder:path.join(__dirname,'opera-extension'));});
 handle('home',()=>navigate(api.homes[0]));
 handle('jisike',()=>navigate(api.homes[2]));
 handle('doc',()=>navigate(api.homes[1]));

 handle('list',loadList);
 handle('cancelList',()=>listAbort?.abort());
 handle('visit',id=>{const ep=state.episodes.find(x=>x.id===id);if(!ep)throw Error('회차 옆 기준 버튼을 먼저 누르세요.');return navigate(ep.page);});
 handle('check',async id=>{
  const ep=state.episodes.find(x=>x.id===id);
  if(!ep)throw Error('회차 옆 기준 버튼을 먼저 누르세요.');
  state.message=ep.title+' · 본편 확인 중';send();
  try{const v=await videoFor(ep);state.message=ep.title+' · 본편 '+v.quality+' 확인';}
  catch(e){state.message=ep.title+' · '+e.message;}send();
 });

 async function folderDialog(program){
  const r=await dialog.showOpenDialog(win,{title:program?program.title+' 저장 폴더':'EBS 기본 폴더',
   properties:['openDirectory','createDirectory'],defaultPath:annual.rootPath(program,settings)||settings.folder});
  if(r.canceled)return;
  if(program)settings.programFolders[program.id]=r.filePaths[0];else settings.folder=r.filePaths[0];
  updateList();state.message='새로 추가하는 회차부터 적용됩니다. 대기·중단 회차는 원래 위치를 유지합니다.';persist();
 }
 handle('folder',()=>folderDialog(null));
 handle('programFolder',()=>{if(state.program)return folderDialog(state.program);});
 handle('openFolder',async id=>{
  const folder=id?state.jobs.find(j=>j.programId===id)?.root:annual.rootPath(state.program,settings);
  if(!folder)return;
  await fs.promises.mkdir(folder,{recursive:true});
  const error=await shell.openPath(folder);if(error)throw Error(error);
 });
 handle('options',(connections,programs,episodes)=>{
  settings.concurrent=Math.max(1,Math.min(16,Math.floor(Number(connections)||8)));
  settings.parallelPrograms=programs===2?2:1;
  settings.parallelEpisodes=episodes===2?2:1;
  if(queue.running&&!stopping)queue.pump();
  persist();return settings.concurrent;
 });
 function ready(){
  if(stopping)throw Error('작업이 중단될 때까지 기다려주세요.');
  if(!bridge.connected)throw Error('먼저 Opera 연결을 누르고 EBS 연동을 확인하세요.');
 }
 function runAdded(count,text,newJobs){
  state.message=text;
  jobRevision++;
  if(!count){persist();return;}
  try{save();}
  catch(e){
   // Do not let an unrecorded addition start automatically in an already active queue.
   for(const j of state.jobs)if(j.status==='대기'&&newJobs.has(j)){
    j.status='중단';j.detail='작업 기록 저장 실패';
   }
   send();throw e;
  }
  queue.start();send();
 }
 handle('start',(ids,programId,revision)=>{
  ready();
  if(!state.program||state.program.id!==programId||state.listing||revision!==state.revision)throw Error('목록을 확인하고 다시 선택하세요.');
  if(!annual.rootPath(state.program,settings))throw Error('저장 폴더를 먼저 선택하세요.');
  if(!Array.isArray(ids)||!ids.length)throw Error('받을 회차를 선택하세요.');
  if(state.jobs.some(j=>j.programId===programId&&queue.tasks.has(j)&&(j.stopAfterCurrent||j.cancelRequested)))throw Error('방송 중단이 끝난 뒤 다시 시도하세요.');
  const previous=new Set(state.jobs.filter(j=>j.status==='대기'));
  const {added,skipped}=annual.enqueue(state.jobs,state.episodes,state.program,settings,ids);
  runAdded(added,added+'편 추가 · 기존 파일·중복·경로 충돌 '+skipped+'편 건너뜀',new Set(state.jobs.filter(j=>!previous.has(j))));
 });
 handle('holdYear',(id,year)=>{
  const count=queue.holdYear(id,year);
  state.message=year+'년 대기 '+count+'편 보류 · 현재 전송은 유지합니다.';
  jobRevision++;persist();
 });
 handle('resume',(id,year,heldOnly=false)=>{
  ready();
  const targets=queue.resumeCandidates(id,year,heldOnly);
  const newJobs=new Set(targets.filter(j=>['중단','실패'].includes(j.status)));
  const count=annual.resume(targets,settings);
  runAdded(count,count+'편 재개 · 기존 파일은 그대로 유지합니다.',newJobs);
 });
 handle('stop',stopWork);
 handle('stopProgram',id=>{
  for(const job of queue.stopGroup(id))running.get(job)?.abort();
  persist();
 });
 handle('pauseProgram',id=>{queue.pauseGroup(id);persist();});
 handle('clear',id=>{
  if(state.jobs.some(j=>j.programId===id&&(queue.tasks.has(j)||j.status==='대기')))throw Error('먼저 방송을 중단하세요.');
  for(const job of state.jobs)if(job.programId===id)annual.remember(job,settings);
  state.jobs=state.jobs.filter(j=>j.programId!==id);
  jobRevision++;updateList();state.message='작업 목록을 비웠습니다. 저장한 파일과 완료 기록은 유지합니다.';persist();
 });
}
app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
app.whenReady().then(async()=>{
 if(!single)return;

 const user=app.getPath('userData');
 settingsFile=path.join(user,'annual-v1.json');
 const config=fs.existsSync(settingsFile)?settingsFile:path.join(user,'settings.json');
 const stored=fs.existsSync(config)?JSON.parse(fs.readFileSync(config,'utf8')):{};
 const {program,episodes=[],jobs=[],...options}=stored;
 settings={folder:'',concurrent:8,parallelPrograms:2,parallelEpisodes:1,programFolders:{},history:{},completed:{},names:{},...options};
 if(!settings.folder&&fs.existsSync('D:\\'))settings.folder='D:\\Downloads\\EBS';
 state.program=program||null;state.episodes=annual.sortRows(episodes);state.jobs=annual.restore(jobs);
 for(const job of state.jobs)annual.remember(job,settings);
 if(state.program)updateList();
 if(state.jobs.some(j=>j.status==='중단'))state.message='Opera를 연결하고 원하는 연도만 재개하세요.';
 queue=new ProgrammeQueue({jobs:()=>state.jobs,limit:()=>settings.parallelPrograms,perProgram:()=>settings.parallelEpisodes,
  run:processJob,change:jobsChanged,finish:()=>{
   stopping=false;
   state.message=!bridge.connected&&state.jobs.some(j=>j.status==='중단')?
    'Opera를 다시 연결하고 중단된 연도를 재개하세요.':'작업 종료 · 연도별 결과를 확인하세요.';
   persist();
   if(quitting)win.close();
  }});
 win=new BrowserWindow({width:1300,height:880,minWidth:960,minHeight:660,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 win.setMenu(null);
 bridge=new OperaBridge();await bridge.start();
 register();await win.loadFile(path.join(__dirname,'index.html'));
 let previous=false;
 const poll=setInterval(()=>{if(previous!==bridge.connected){previous=bridge.connected;send();}},1000);
 win.on('close',e=>{
  if(!queue.running)return;
  e.preventDefault();if(quitting)return;
  if(dialog.showMessageBoxSync(win,{type:'question',buttons:['계속 다운로드','중단하고 종료'],defaultId:0,cancelId:0,
   message:'다운로드를 중단하고 종료할까요?'})===1){quitting=true;stopWork();}
 });
 win.on('closed',()=>{publisher.close();listAbort?.abort();clearInterval(poll);bridge.close();});
}).catch(e=>{dialog.showErrorBox('EBS 시작 오류',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
