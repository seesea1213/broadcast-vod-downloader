'use strict';
const {app,BrowserWindow,session,ipcMain,dialog,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const {spawn}=require('node:child_process');
const {OperaBridge,pageURL}=require('./bridge.cjs');
const api=require('./api.cjs'),media=require('./media.cjs');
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
function save(){fs.writeFileSync(settingsFile+'.new',JSON.stringify(settings));fs.renameSync(settingsFile+'.new',settingsFile);}
let jobPage=0;
function snapshot(withList=true){
 const {episodes,catalog,jobs,...rest}=state;
 const pages=Math.max(1,Math.ceil(jobs.length/60));
 jobPage=Math.min(pages-1,jobPage);
 const runningJobs=jobs.filter(j=>j.status==='다운로드'||j.status==='주소 확인');
 const pageJobs=jobs.slice(jobPage*60,jobPage*60+60);
 const display=[...runningJobs,...pageJobs.filter(j=>!runningJobs.includes(j))];
 const success=jobs.filter(j=>j.status==='완료').length,failed=jobs.filter(j=>j.status==='실패').length;

 return {...rest,jobs:display,jobPage,pages,success,failed,jobTotal:jobs.length,connected:bridge.connected,...(withList?{episodes,catalog}:{}),settings:{folder:settings.folder,concurrent:settings.concurrent,parallelPrograms:settings.parallelPrograms},runningCount:queue.tasks.size,active:queue.running};
}
let last=-1;
const publisher=createStatePublisher(()=>{
 if(win&&!win.isDestroyed()){win.webContents.send('ebs:state',snapshot(last!==state.revision));last=state.revision;}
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
  state.program=p;state.episodes=result.rows.map(ep=>({...ep,folderName:media.outputFolder('',ep),fileName:media.episodeFileName(ep)+'.mp4'}));state.revision++;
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
  const video=await videoFor(job,c.signal);
  c.signal.throwIfAborted();
  await fs.promises.mkdir(job.folder,{recursive:true});
  job.status='다운로드';job.quality=video.quality;job.detail='본편 확인 완료 · 전송 시작';send();
  let recent=0;
  try{await media.download({job,video,fetch:fetchMedia,parallel:settings.concurrent,signal:c.signal,progress:(n,size,speed,count)=>{
   if(Date.now()-recent<450&&n!==size)return;recent=Date.now();
   job.detail=(100*n/size).toFixed(1)+'% · '+(speed/1048576).toFixed(1)+' MB/s · '+count+'개 연결';send();
  }});}catch(e){
   if(/HTTP 40[13]/.test(e.message))throw Error(e.message+' · Opera에서 주소 확인은 성공했지만 영상 서버가 PC 직접 연결을 거부했습니다.');
   throw e;
  }
  job.status='완료';job.detail=job.final;
  settings.completed[job.id]=job.final;
  try{save();}catch{job.detail+=' · 완료 기록 저장 실패';}
 }catch(e){
  job.status=c.signal.aborted||job.cancelRequested?'중단':'실패';
  job.detail=job.status==='중단'?'사용자 중단':e.message.replace(/https?:\/\/\S+/g,'[EBS]');
 }finally{running.delete(job);send();}
}
function stopWork(){stopping=true;queue.stop();for(const c of running.values())c.abort();}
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
 handle('visit',id=>{const ep=state.episodes.find(x=>x.id===id);if(!ep)throw Error('회차 제목을 먼저 클릭하세요.');return navigate(ep.page);});
 handle('check',async id=>{
  const ep=state.episodes.find(x=>x.id===id);
  if(!ep)throw Error('회차 제목을 먼저 클릭하세요.');
  state.message=ep.title+' · 본편 확인 중';send();
  try{const v=await videoFor(ep);state.message=ep.title+' · 본편 '+v.quality+' 확인';}
  catch(e){state.message=ep.title+' · '+e.message;}send();
 });
 handle('folder',async()=>{
  const r=await dialog.showOpenDialog(win,{title:'모든 방송의 저장 폴더',properties:['openDirectory','createDirectory'],defaultPath:settings.folder});
  if(!r.canceled){settings.folder=r.filePaths[0];save();send();}
 });
 handle('openFolder',()=>{const folder=settings.folder;if(folder)return shell.openPath(folder);});
 handle('start',(ids,concurrent,parallelPrograms,revision)=>{
  if(stopping)throw Error('작업이 중단될 때까지 기다려주세요.');
  if(!bridge.connected)throw Error('먼저 Opera 열기·연결을 누르고 EBS 연동을 확인하세요.');
  if(!state.program||state.listing||revision!==state.revision)throw Error('목록을 확인한 후 다시 선택하세요.');
  const program=state.program,root=settings.folder;
  if(!root)throw Error('저장 폴더를 먼저 선택해주세요.');
  const wanted=new Set(ids);
  if(!wanted.size)throw Error('다운로드할 회차를 체크하세요.');
  fs.mkdirSync(root,{recursive:true});
  settings.concurrent=Math.min(8,Math.max(1,Math.floor(Number(concurrent)||8)));
  settings.parallelPrograms=Math.min(2,Math.max(1,Math.floor(Number(parallelPrograms)||2)));
  let count=0,skip=0;
  const busy=new Set(state.jobs.filter(j=>['대기','주소 확인','다운로드'].includes(j.status)).map(j=>j.id));
  for(const ep of state.episodes){
   const id=ep.id;if(!wanted.has(id))continue;
   const folder=media.outputFolder(root,ep);
   const base=media.episodeFileName(ep),key=path.join(folder,base).toLowerCase();
   const final=path.join(folder,base+(settings.names[key]&&settings.names[key]!==id?' ['+id+']':'')+'.mp4');
   if(busy.has(id)||fs.existsSync(final)||(settings.completed[id]&&path.dirname(settings.completed[id])===folder&&fs.existsSync(settings.completed[id]))){skip++;continue;}
   settings.names[key]??=id;
   state.jobs.push({...ep,programId:program.id,programTitle:program.title,status:'대기',detail:'',folder,final});count++;
  }
  save();state.message=count+'건 추가 · 기존 파일 및 중복 '+skip+'건 건너뜀';if(count)queue.start();send();
 });
 handle('stop',()=>{stopWork();send();});
 handle('stopProgram',id=>{for(const job of queue.stopGroup(id))running.get(job)?.abort();send();});
 handle('pauseProgram',id=>{queue.pauseGroup(id);send();});
 handle('jobPage',n=>{jobPage=Math.max(0,Math.floor(Number(n)||0));send();});
 handle('clear',()=>{state.jobs=state.jobs.filter(j=>['대기','주소 확인','다운로드'].includes(j.status));send();});
}
app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
app.whenReady().then(async()=>{
 if(!single)return;
 settingsFile=path.join(app.getPath('userData'),'settings.json');
 try{settings=JSON.parse(fs.readFileSync(settingsFile,'utf8'));}catch{}
 settings={folder:'',concurrent:8,parallelPrograms:2,completed:{},names:{},...settings};
 queue=new ProgrammeQueue({jobs:()=>state.jobs,limit:()=>settings.parallelPrograms,run:processJob,change:send,finish:()=>{stopping=false;state.message='작업 종료 · 작업 목록에서 회차별 결과를 확인하세요.';send();}});
 win=new BrowserWindow({width:980,height:960,minWidth:760,minHeight:660,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 win.setMenu(null);
 bridge=new OperaBridge();await bridge.start();
 register();await win.loadFile(path.join(__dirname,'index.html'));
 let previous=false;
 const poll=setInterval(()=>{if(previous!==bridge.connected){previous=bridge.connected;send();}},1000);
 win.on('close',e=>{if(queue.running){if(!dialog.showMessageBoxSync(win,{type:'question',buttons:['계속 다운로드','중단하고 종료'],defaultId:0,cancelId:0,message:'다운로드를 중단하고 종료할까요?'})){e.preventDefault();return;}stopWork();}});
 win.on('closed',()=>{publisher.close();listAbort?.abort();clearInterval(poll);bridge.close();});
}).catch(e=>{dialog.showErrorBox('EBS 시작 오류',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
