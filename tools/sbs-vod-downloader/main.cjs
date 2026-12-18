const {app, BrowserWindow, ipcMain, dialog, shell} = require('electron');
const fs = require('node:fs'), path = require('node:path'), {spawn} = require('node:child_process');
const core = require('./core.cjs');
const {runProcess,savedRate}=require('./process-runner.cjs');
const {createStatePublisher}=require('./state-updates.cjs');
const {OperaBridge}=require('./bridge.cjs');
const {ProgrammeQueue}=require('./queue.cjs');
const annual=require('./annual.cjs');
const {prepareWorkspace,ensureMP4,checkpointIndex}=require('./workspace.cjs');
const {setTimeout:delay}=require('node:timers/promises');
app.setName('SBS 무료 회차 다운로더');
const singleInstance=app.requestSingleInstanceLock();if(!singleInstance)app.quit();
app.on('second-instance',()=>{if(win&&!win.isDestroyed()){if(win.isMinimized())win.restore();win.focus();}});
let win, bridge, settings, settingsFile, listAbort, queue, active = false, stopping = false;
const controls=new Map();
let state = {url:'https://allvod.sbs.co.kr/free', program:null, episodes:[], jobs:[], message:'Opera에서 프로그램을 선택한 뒤 회차 불러오기를 눌러주세요.', listing:false, active:false};
function save(){
  const file=settingsFile+'.new';
  const {jobs,program,episodes,url}=state;
  fs.writeFileSync(file,JSON.stringify({...settings,jobs,program,episodes,url}),{encoding:'utf8',flush:true});
  fs.renameSync(file,settingsFile);
}
function persist(){
  try{save();}catch(e){state.message='작업 기록 저장 실패 · '+e.message;}
  send();
}
function snapshot(){
  const connected=!!bridge?.connected,ready=connected&&!!bridge.canSelectPage;
  const transfers=[...controls.keys()].filter(j=>j.status==='다운로드');
  const rates=transfers.map(j=>savedRate(j)).filter(r=>r!==null);
  return {...state,revision:state.catalogRevision||0,folder:annual.root(state.program,settings),
    transferring:transfers.length,savedBps:rates.length?rates.reduce((a,b)=>a+b,0):null,
    active,runningCount:queue?.tasks.size||0,connected,ready,parallel:settings.parallelPrograms,parallelEpisodes:settings.parallelEpisodes,
    concurrent:settings.concurrent,jobs:state.jobs.map(({id,programId,programTitle,title,date,year,status,detail,stopAfterCurrent,yearHeld})=>
      ({id,programId,programTitle,title,date,year,status:yearHeld&&status==='중단'?'보류':status,detail,stopAfterCurrent}))};
}
const publisher=createStatePublisher(()=>{if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed()){try{win.webContents.send('sbs:state',snapshot());}catch{}}});
function send() {publisher.notify();}
const getJSON=(url,signal)=>bridge.requestJSON(url,signal);
async function loadList() {
  if(state.listing)return;
  const controller=new AbortController();listAbort=controller;state.listing=true;state.message='Opera에서 선택한 프로그램을 확인합니다.';send();
  try {
    const {url}=await bridge.requestPage(controller.signal);
    const program=await core.discover(url,u=>getJSON(u,controller.signal));
    const episodes=await core.listAll(program,getJSON,(rows,total)=>{state.message=`${program.title} · 전체 ${total}건 확인 / 무료 ${rows.length}건 · 목록 불러오는 중`;send();},controller.signal);
    controller.signal.throwIfAborted();
    program.id=String(program.id);
    const rows=annual.catalogue(episodes,program,settings);
    state.url=url;state.program=program;state.episodes=rows;state.catalogRevision=(state.catalogRevision||0)+1;
    save();state.message=`${program.title} · 무료 ${episodes.length}회차 목록 완료. 다른 프로그램은 목록 버튼을 눌러 불러오세요.`;
  }catch(e){state.message=controller.signal.aborted?'목록 불러오기를 중단했습니다.':e.message;}
  finally{state.listing=false;listAbort=null;send();}
}
function operaPath() {
  return [settings.opera,path.join(process.env.LOCALAPPDATA||'','Programs/Opera/opera.exe'),path.join(process.env.LOCALAPPDATA||'','Programs/Opera/launcher.exe'),path.join(process.env.ProgramFiles||'C:/Program Files','Opera/opera.exe'),path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Opera/opera.exe')].find(p=>p && fs.existsSync(p));
}
async function openOpera(target=state.url,extensions=false) {
  let exe=operaPath();
  if(!exe){const r=await dialog.showOpenDialog(win,{title:'Opera의 opera.exe 또는 launcher.exe를 선택해주세요.',properties:['openFile'],filters:[{name:'Opera',extensions:['exe']}]});if(r.canceled)return;exe=r.filePaths[0];settings.opera=exe;save();}
  const u=new URL(target);if(!/^https:$/.test(u.protocol) || !/(^|\.)sbs\.co\.kr$/.test(u.hostname))throw Error('SBS의 https 주소를 입력해주세요.');
  const url=extensions?'opera://extensions':bridge.connectionURL(u.href);
  await new Promise((resolve,reject)=>{const p=spawn(exe,[url],{detached:true,stdio:'ignore',windowsHide:false});p.once('error',reject);p.once('spawn',()=>{p.unref();resolve();});});
}
function binaries() {
  const dirs = [path.join(__dirname,'bin'), path.join(path.dirname(process.execPath),'bin')];
  const pick = name => dirs.map(d => path.join(d,name)).find(p => fs.existsSync(p));
  return {yt:pick('yt-dlp.exe'), ff:settings.ffmpeg && fs.existsSync(settings.ffmpeg) ? settings.ffmpeg : pick('ffmpeg.exe')};
}
function run(executable,args,job,signal){return runProcess(executable,args,job,signal,send);}
async function processJob(job){
  const controller=new AbortController(),signal=controller.signal;
  controls.set(job,controller);
  const cancelled=()=>signal.aborted||job.cancelRequested||stopping;
  try{
    const {yt,ff}=binaries();
    for(let attempt=0;attempt<2;attempt++){
      let workspace;
      try{
        if(cancelled())throw Error('사용자 중단');
        if(annual.present(job.final)){job.status='완료';job.detail='기존 파일 유지';break;}
        job.status='주소 확인';job.detail='무료 전체 영상 주소 요청 중';send();
        const video=await core.freshVideo(job.id,url=>getJSON(url,signal));
        if(cancelled())throw Error('사용자 중단');
        await fs.promises.mkdir(job.folder,{recursive:true});
        workspace=await prepareWorkspace(job.workFolder||job.folder,job.id);
        if(cancelled())throw Error('사용자 중단');
        if(job.quality&&job.quality!==video.quality&&await checkpointIndex(workspace)){
          throw Error('이전 화질과 달라 이어받기를 보류했습니다. 기존 '+job.quality+' 파일은 유지됩니다.');
        }
        job.quality=video.quality;job.status='다운로드';job.detail=video.quality+' · '+settings.concurrent+'개 조각 병렬';send();
        await run(yt,core.downloadArgs(video.url,workspace.template,ff,settings.concurrent),job,signal);
        if(cancelled())throw Error('사용자 중단');
        if(!annual.present(workspace.working))throw Error('MP4 파일 생성이 완료되지 않았습니다.');
        await ensureMP4(workspace.working,ff,job,signal,run);
        if(cancelled())throw Error('사용자 중단');
        if(fs.existsSync(job.final))throw Error('같은 이름의 파일이 있어 기존 파일을 유지했습니다.');
        // Publish without replacing an existing destination, even if another writer wins the race.
        try{await fs.promises.link(workspace.working,job.final);}
        catch(e){
          if(!['EPERM','ENOTSUP','EOPNOTSUPP','EINVAL'].includes(e.code)||fs.existsSync(job.final))throw e;
          await fs.promises.rename(workspace.working,job.final);
        }
        job.status='완료';job.detail=video.quality+' · '+job.final;
        settings.completed[job.id]=job.final;
        settings.history[job.id]={id:job.id,programId:job.programId,programTitle:job.programTitle,slug:job.slug,
          date:job.date,year:job.year,final:job.final,status:'완료'};
        const ep=state.episodes.find(e=>e.id===job.id);
        if(ep)ep.saved='저장 완료';
        try{await annual.cleanup(job);}catch{job.detail+=' · 임시 파일 정리 보류';}
        break;
      }catch(e){
        if(!cancelled()&&e instanceof core.EpisodeUnavailable){
          job.status='건너뜀';job.detail=e.message;
          state.message=job.programTitle+' · '+job.number+'회 제공 중단으로 건너뛰었습니다.';
          break;
        }
        if(cancelled()||attempt||!annual.transient(e))throw e;
        const index=workspace?await checkpointIndex(workspace):0;
        job.status='재시도';job.detail=index?'전송 오류 · '+index+'개 조각 유지 후 이어받습니다.':'전송 오류 · 새 주소로 한 번 더 시도합니다.';send();
        await delay(3000,undefined,{signal});
        if(cancelled())throw Error('사용자 중단');
        if(!index&&workspace)await annual.cleanup(job);
      }
    }
  }catch(e){
    job.status=cancelled()?'중단':'실패';
    job.detail=cancelled()?'다음 재개 시 이어받습니다.':e.message;
    if(!cancelled())queue.pauseGroup(job.programId);
  }finally{controls.delete(job);persist();}
}
function ready(){
  if(stopping)throw Error('중단 처리가 끝날 때까지 기다려주세요.');
  if(!bridge.connected||!bridge.canSelectPage)throw Error('Opera 연결 후 SBS 탭을 열어 두세요.');
  const {yt,ff}=binaries();
  if(!yt||!ff)throw Error('yt-dlp와 FFmpeg 파일을 확인하세요.');
}
function limited(value,max){return Math.max(1,Math.min(max,Math.floor(Number(value)||max)));}
function work(){if(!active){active=true;stopping=false;}queue.start();send();}
function stopWork(){stopping=true;queue.stop();for(const controller of controls.values())controller.abort();}
function register() {
  const handle = (name, fn) => ipcMain.handle('sbs:'+name, async (_, ...args) => {try{return await fn(...args);}catch(e){return {error:e.message};}});
  handle('state',()=>snapshot());
  handle('navigate',input=>openOpera(input));
  handle('extensions',()=>openOpera(state.url,true));
  handle('extensionFolder',()=>{const folder=path.join(path.dirname(process.execPath),'opera-extension');return shell.openPath(fs.existsSync(folder)?folder:path.join(__dirname,'opera-extension'));});
  handle('list',loadList);
  handle('cancelList',()=>listAbort?.abort());
  handle('folder',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory'],defaultPath:settings.folder}); if(!r.canceled){settings.folder=r.filePaths[0];state.message='새 작업부터 적용합니다. 방송 전용 폴더가 우선합니다.';save();send();}});
  handle('programFolder',async()=>{if(!state.program)throw Error('먼저 방송의 회차 목록을 불러와주세요.');const program={...state.program};const r=await dialog.showOpenDialog(win,{title:program.title+' 저장 폴더',properties:['openDirectory','createDirectory'],defaultPath:settings.programFolders[program.id] || settings.folder});if(!r.canceled){settings.programFolders[program.id]=r.filePaths[0];state.message='새 작업은 이 폴더 아래 연도별로 저장합니다.';save();send();}});
  handle('ffmpeg',async()=>{const r=await dialog.showOpenDialog(win,{filters:[{name:'FFmpeg',extensions:['exe']}],properties:['openFile']});if(!r.canceled){settings.ffmpeg=r.filePaths[0];save();send();}});
  handle('options',(concurrent,parallel,episodes)=>{
    settings.concurrent=limited(concurrent,16);settings.parallelPrograms=limited(parallel,2);
    settings.parallelEpisodes=limited(episodes,2);
    save();if(active)queue.pump();send();return settings.concurrent;
  });
  handle('start',(ids,programId)=>{
    ready();
    if(state.listing||!state.program||state.program.id!==programId)throw Error('현재 방송 목록을 확인하세요.');
    if(!Array.isArray(ids)||!ids.length)throw Error('회차를 체크해주세요.');
    if([...queue.tasks.keys()].some(j=>j.programId===programId&&(j.stopAfterCurrent||j.cancelRequested)))throw Error('중단 처리 중입니다.');
    const count=annual.queueSelected(state,settings,ids);
    save();send();
    if(!count)throw Error('새로 받거나 재개할 회차가 없습니다.');
    state.message=state.program.title+' · '+count+'편 · 방송일 순으로 받습니다.';work();
  });
  handle('holdYear',(id,year)=>{
    const count=queue.holdYear(id,year);
    if(!count)throw Error('이 연도에 대기 중인 회차가 없습니다.');
    state.message=year+'년 대기 '+count+'편 보류 · 진행 중인 전송은 계속됩니다.';
    persist();
  });
  handle('resume',(id,year,heldOnly=false)=>{
    ready();
    const targets=queue.resumeCandidates(id,year,heldOnly);
    const count=annual.resume(targets,settings,id,year);
    save();send();
    if(!count)throw Error('재개할 회차가 없습니다.');
    state.message=(year?year+'년':'전체 연도')+' · '+count+'편 재개';
    work();
  });
  handle('retrySkipped',(programId,id)=>{
    ready();
    const job=state.jobs.find(j=>j.id===id&&j.programId===programId);
    if(!job||queue.tasks.has(job)||job.status!=='건너뜀')throw Error('이미 처리 중이거나 건너뛴 회차가 아닙니다.');
    if([...queue.tasks.keys()].some(j=>j.programId===programId&&(j.stopAfterCurrent||j.cancelRequested)))throw Error('중단 처리 중입니다.');
    const queued=annual.retrySkipped(job,settings);
    save();send();
    if(!queued)throw Error('기존 파일이나 게시 기록을 확인하세요.');
    state.message=job.programTitle+' · '+job.number+'회 다시 시도';work();
  });
  handle('stop',()=>{if(active){stopWork();persist();}});
  handle('stopProgram',id=>{
    for(const job of queue.stopGroup(id))controls.get(job)?.abort();
    state.message='이 방송만 중단했습니다. 이어받기 기록은 유지합니다.';persist();
  });
  handle('pauseProgram',id=>{
    queue.pauseGroup(id);state.message='진행 중인 회차를 완료한 뒤 이 방송만 멈춥니다.';persist();
  });
  handle('clear',id=>{
    if(state.jobs.some(j=>j.programId===id&&(queue.tasks.has(j)||j.status==='대기')))throw Error('이 방송을 먼저 중단하세요.');
    if(dialog.showMessageBoxSync(win,{message:'이 방송의 작업 목록을 비울까요?',detail:'저장한 영상과 완료 기록, 이어받기 파일은 유지됩니다.',
      buttons:['취소','목록 비우기'],defaultId:0,cancelId:0})!==1)return;
    state.jobs=state.jobs.filter(j=>j.programId!==id);
    if(state.program)state.episodes=annual.catalogue(state.episodes,state.program,settings);
    state.catalogRevision=(state.catalogRevision||0)+1;persist();
  });
  handle('openFolder',async id=>{
    const job=id&&state.jobs.find(j=>j.programId===id);
    const folder=job?path.dirname(job.folder):annual.root(state.program,settings);
    await fs.promises.mkdir(folder,{recursive:true});
    const error=await shell.openPath(folder);if(error)throw Error(error);
  });
  handle('refreshLink',async id=>{
    const ep=state.episodes.find(x=>x.id===String(id)); if(!ep) throw Error('회차를 선택해주세요.');
    const v=await core.freshVideo(ep.id,getJSON);
    const {canceled,filePath}=await dialog.showSaveDialog(win,{defaultPath:path.join(settings.folder || app.getPath('downloads'),core.cleanName(ep.title)+'_주소.txt'),filters:[{name:'영상 주소',extensions:['txt']}]});
    if(!canceled){fs.writeFileSync(filePath,v.url+'\r\n','utf8');state.message=`${v.quality} 영상 주소 저장 완료: ${filePath}`;send();}
  });
}
app.whenReady().then(async()=>{
  if(!singleInstance)return;
  const root=app.getPath('userData');
  settingsFile=path.join(root,'annual-v1.json');
  const source=fs.existsSync(settingsFile)?settingsFile:path.join(root,'settings.json');
  const saved=fs.existsSync(source)?JSON.parse(fs.readFileSync(source,'utf8')):{};
  const {episodes=[],program=null,url,jobs=[],...prefs}=saved;
  settings={concurrent:8,parallelEpisodes:2,parallelPrograms:2,programFolders:{},completed:{},names:{},history:{},...prefs};
  settings.folder||=path.join(app.getPath('downloads'),'SBS');
  settings.concurrent=settings.fragmentWindowVersion?limited(settings.concurrent,16):8;
  settings.parallelEpisodes=limited(settings.parallelEpisodes,2);
  settings.fragmentWindowVersion=1;settings.parallelPrograms=limited(settings.parallelPrograms,2);
  state.jobs=annual.restore(jobs);
  if(program){
    state.program=program;state.episodes=annual.catalogue(episodes,program,settings);
    state.url=url||state.url;state.message='이전 목록을 복원했습니다. Opera 연결 후 원하는 연도를 선택하세요.';
  }
  queue=new ProgrammeQueue({jobs:()=>state.jobs,limit:()=>settings.parallelPrograms,perProgram:()=>settings.parallelEpisodes,run:processJob,change:send,finish:()=>{
    active=false;stopping=false;
    state.message=state.jobs.some(annual.paused)?'보류된 회차는 오른쪽에서 연도별로 재개할 수 있습니다.':'선택한 작업이 끝났습니다.';send();
  }});
  win=new BrowserWindow({width:1180,height:840,minWidth:950,minHeight:660,title:'SBS Opera 무료 회차 다운로더',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.setMenu(null);
  bridge=new OperaBridge();
  await bridge.start();register();win.loadFile('index.html');
  const poll=setInterval(send,2500);poll.unref();
  win.on('close',e=>{if(active){const choice=dialog.showMessageBoxSync(win,{type:'question',buttons:['계속 다운로드','중단하고 종료'],defaultId:0,cancelId:0,message:'다운로드를 중단하고 종료할까요?'});if(choice===0){e.preventDefault();return;}stopWork();persist();}});
  win.on('closed',()=>{publisher.close();listAbort?.abort();clearInterval(poll);bridge.close();});
}).catch(e=>{dialog.showErrorBox('SBS 다운로더 시작 오류',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
