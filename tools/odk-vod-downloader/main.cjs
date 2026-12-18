const {app, BrowserWindow, WebContentsView, ipcMain, dialog, shell} = require('electron');
const fs = require('node:fs'), path = require('node:path');
const core = require('./core.cjs');
const {ProgrammeQueue}=require('./queue.cjs');
const official=require('./official.cjs');
const {runProcess}=require('./process-runner.cjs');
const {createStatePublisher}=require('./state-updates.cjs');
const {createTitleCoordinator}=require('./title-coordinator.cjs');
const {cleanupEpisodeTemps}=require('./temp-files.cjs');
const {prepareWorkspace,cleanupWorkspace,paths:workspacePaths,ensureMP4}=require('./workspace.cjs');
app.setName('ODK 본편 다운로더');
const singleInstance=app.requestSingleInstanceLock();if(!singleInstance)app.quit();
app.on('second-instance',()=>{if(win&&!win.isDestroyed()){if(win.isMinimized())win.restore();win.focus();}});
let win, view, settings, settingsFile, listAbort, queue, active = false, stopping = false, detectedSlug='';
const controls=new Map();
let enqueueEpoch=0;const programEpochs=new Map();
let titleCache={},titleCacheFile;const enqueueControllers=new Map();
async function fetchOfficial(url,options={}){const controller=new AbortController();const abort=()=>controller.abort();options.signal?.addEventListener('abort',abort,{once:true});if(options.signal?.aborted)abort();const timer=setTimeout(abort,20000);try{const r=await view.webContents.session.fetch(url,{...options,credentials:'omit',signal:controller.signal});if(!r.ok)throw Error('공식 회차 HTTP '+r.status);return await r.text();}finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort);}}
const fillTitles=(...args)=>titleCoordinator(...args);
let titleCoordinator;
function abortPending(programId){for(const [controller,id]of enqueueControllers)if(programId===undefined||id===programId)controller.abort();}
let state = {url:'https://www.ondemandkorea.com/', program:null, episodes:[], jobs:[], message:'왼쪽에서 방송을 선택하면 전체 회차를 불러옵니다.', listing:false, active:false};
function save() { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); }
function snapshot(){return {...state,settings:{folder:settings.folder,concurrent:settings.concurrent,parallelPrograms:settings.parallelPrograms,programFolders:settings.programFolders},active,runningCount:queue?.tasks.size || 0,connected:true};}
const publisher=createStatePublisher(()=>{if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed()){try{win.webContents.send('odk:state',snapshot());}catch{}}});
function send(){publisher.notify();}
async function getJSON(url,signal){
  core.apiURL(url);const controller=new AbortController();
  const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)controller.abort();
  const timer=setTimeout(abort,30000);
  try{const response=await view.webContents.session.fetch(url,{headers:core.apiHeaders(),credentials:'omit',signal:controller.signal});const data=await response.json();if(!response.ok)throw Error(data?.messages?.__default || data?.title || `ODK HTTP ${response.status}`);return data;}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
function layout(){const [w,h]=win.getContentSize();view.setBounds({x:0,y:62,width:Math.max(250,w-570),height:Math.max(100,h-62)});}
async function loadList(input=state.url){
  listAbort?.abort();const controller=listAbort=new AbortController();state.listing=true;state.message='ODK에서 프로그램 정보를 확인합니다.';send();
  try{
    const get=(url)=>getJSON(url,controller.signal);
    const program=await core.discover(input,get);if(controller!==listAbort)return;
    const rows=await core.listAll(program,getJSON,(rows,total)=>{if(controller!==listAbort)return;state.message=`${program.title} · ${rows.length}/${total}회차 · 전체 목록 불러오는 중`;send();},controller.signal);
    if(controller!==listAbort)return;state.program=program;state.episodes=rows;
    const titles=await fillTitles(program,rows,controller.signal,message=>{if(controller===listAbort){state.message=message;send();}});
    if(controller!==listAbort)return;
    state.message=`${program.title} · ${rows.length}회차 목록 완료 · 공식 제목 ${titles.official}건 · ODK 제목 ${titles.odk}건${titles.error?' · 방송사 조회 오류로 일부 대체':''}${titles.fallback?' · 미확인 '+titles.fallback+'건은 프로그램명 사용':''}. 체크한 회차만 받습니다.`;
  }catch(e){if(controller===listAbort)state.message=controller.signal.aborted?'회차 목록 로딩을 중단했습니다.':e.message;}
  finally{if(controller===listAbort){listAbort=null;state.listing=false;send();}}
}
async function navigate(input){const u=new URL(input);if(u.protocol!=='https:' || !/(^|\.)ondemandkorea\.com$/.test(u.hostname))throw Error('ODK의 https 주소를 입력해주세요.');await view.webContents.loadURL(u.href);}
function binaries() {
  const dirs = [path.join(__dirname,'bin'), path.join(path.dirname(process.execPath),'bin')];
  const pick = name => dirs.map(d => path.join(d,name)).find(p => fs.existsSync(p));
  return {yt:pick('yt-dlp.exe'), ff:settings.ffmpeg && fs.existsSync(settings.ffmpeg) ? settings.ffmpeg : pick('ffmpeg.exe')};
}
function run(executable,args,job,signal){return runProcess(executable,args,job,signal,send);}
async function processJob(job) {
      const controller=new AbortController();controls.set(job,controller);
      try {
        if(job.cancelRequested || stopping){job.status='중단';return;}
        const {yt,ff} = binaries();
        const workspace=await prepareWorkspace(job.folder,job.id);job.working=workspace.working;job.template=workspace.template;
        controller.signal.throwIfAborted();
        job.status = '주소 확인'; job.detail = '지금 유효한 전체 영상 주소를 요청합니다.'; send();
        const video = await core.freshVideo(job.id, url=>getJSON(url,controller.signal));
        if (controller.signal.aborted || job.cancelRequested || stopping) { job.status='중단'; return; }
        job.quality=video.quality;job.status='다운로드'; job.detail=`${video.quality} · ${settings.concurrent}개 조각 병렬 · 순서대로 병합·정리`; send();
        await run(yt, core.downloadArgs(video.url, job.template, ff, settings.concurrent), job,controller.signal);
        if(controller.signal.aborted || job.cancelRequested)throw Error('사용자 중단');
        const finalFile = job.final;
        if (!fs.existsSync(job.working) || !fs.statSync(job.working).size) throw Error('MP4 파일 생성이 완료되지 않았습니다.');
        await ensureMP4(job.working,ff,job,controller.signal,run);
        if (fs.existsSync(finalFile)) throw Error('같은 이름의 파일이 이미 있습니다. 기존 파일은 유지했습니다.');
        fs.renameSync(job.working, finalFile);
        job.status='완료'; job.detail=`${video.quality} · ${finalFile}`;
        settings.completed[job.id] = finalFile; save();
        try{await cleanupWorkspace(job.folder,job.id);const result=await cleanupEpisodeTemps(job.folder,job.id);if(result.failed)job.detail+=` · 임시 파일 ${result.failed}개 정리 보류`;}catch{job.detail+=' · 임시 파일 정리 보류';}
      } catch (e) {job.status=controller.signal.aborted || job.cancelRequested || stopping ? '중단' : '실패'; job.detail=e.message;}
      finally{controls.delete(job);}
      send();
}
function work(){if(!active){active=true;stopping=false;}queue.start();send();}
function stopWork(){abortPending();enqueueEpoch++;stopping=true;queue.stop();for(const controller of controls.values())controller.abort();}
function register() {
  const handle = (name, fn) => ipcMain.handle('odk:'+name, async (_, ...args) => {try{return await fn(...args);}catch(e){return {error:e.message};}});
  handle('state',()=>snapshot());
  handle('navigate',navigate);
  handle('back',()=>{if(view.webContents.navigationHistory.canGoBack())view.webContents.navigationHistory.goBack();});
  handle('forward',()=>{if(view.webContents.navigationHistory.canGoForward())view.webContents.navigationHistory.goForward();});
  handle('home',()=>navigate('https://www.ondemandkorea.com/'));
  handle('reload',()=>view.webContents.reload());
  handle('list',()=>loadList());
  handle('cancelList',()=>listAbort?.abort());
  handle('folder',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory'],defaultPath:settings.folder}); if(!r.canceled){settings.folder=r.filePaths[0];save();send();}});
  handle('programFolder',async()=>{if(!state.program)throw Error('먼저 방송의 회차 목록을 불러와주세요.');const program={...state.program};const r=await dialog.showOpenDialog(win,{title:program.title+' 저장 폴더',properties:['openDirectory','createDirectory'],defaultPath:settings.programFolders[program.id] || settings.folder});if(!r.canceled){settings.programFolders[program.id]=r.filePaths[0];save();send();}});
  handle('ffmpeg',async()=>{const r=await dialog.showOpenDialog(win,{filters:[{name:'FFmpeg',extensions:['exe']}],properties:['openFile']});if(!r.canceled){settings.ffmpeg=r.filePaths[0];save();send();}});
  handle('start', async (ids, concurrent, parallelPrograms) => {
    if(stopping)throw Error('현재 작업이 중단될 때까지 기다려주세요.');
    if(!state.program)throw Error('먼저 방송의 회차 목록을 불러와주세요.');
    const program={...state.program},wanted=new Set(Array.isArray(ids)?ids.map(String):[]),selected=state.episodes.filter(e=>wanted.has(e.id)).map(e=>({...e}));
    const epoch=enqueueEpoch,programEpoch=programEpochs.get(program.id) || 0;
    const folder=settings.programFolders[program.id] || settings.folder;
    if (!folder) throw Error('저장 폴더를 먼저 선택해주세요.');
    if (!Array.isArray(ids) || !ids.length) throw Error('다운로드할 회차를 체크해주세요.');
    const {yt,ff}=binaries(); if(!yt) throw Error('bin/yt-dlp.exe 파일을 찾지 못했습니다. ZIP 전체를 풀어주세요.'); if(!ff) throw Error('FFmpeg 선택 버튼으로 ffmpeg.exe를 지정해주세요.');
    const controller=new AbortController();enqueueControllers.set(controller,program.id);
    try{await fillTitles(program,selected,controller.signal);}finally{enqueueControllers.delete(controller);}
    if(epoch!==enqueueEpoch || programEpoch!==(programEpochs.get(program.id) || 0))throw Error('제목 조회 중 작업 추가가 중단됐습니다.');
    await fs.promises.mkdir(folder,{recursive:true});
    if(epoch!==enqueueEpoch || programEpoch!==(programEpochs.get(program.id)||0))return;
    settings.concurrent=Math.min(8,Math.max(1,Math.floor(Number(concurrent)||8)));settings.parallelPrograms=Math.min(2,Math.max(1,Math.floor(Number(parallelPrograms)||2))); save();
    let count=0,skip=0;
    for (const ep of selected) {
      const id=ep.id;
      if(state.jobs.some(j=>j.id===id && ['대기','주소 확인','다운로드'].includes(j.status))) continue;
      if(settings.completed[id] && path.dirname(settings.completed[id]).toLowerCase()===folder.toLowerCase() && fs.existsSync(settings.completed[id])) {skip++;continue;}
      const base=core.episodeFileName(ep), existingId=settings.names[base];
      const fileBase=existingId && existingId!==id ? `${base} [${id}]` : base;
      settings.names[fileBase]=id;
      const final=path.join(folder,fileBase+'.mp4');
      if(fs.existsSync(final) && !state.jobs.some(j=>j.id===id && j.final===final)) {skip++;continue;}
      state.jobs.push({...ep,programId:program.id,programTitle:program.title,status:'대기',detail:'',folder,final,...workspacePaths(folder,id)}); count++;
    }
    save(); state.message=`${count}건 추가${skip ? ` · 기존 완료 파일 ${skip}건 건너뜀` : ''}`;send();work();
  });
  handle('stop',()=>{state.message='전체 다운로드 중단 중입니다. 부분 파일은 재시도에 사용합니다.';stopWork();send();});
  handle('stopProgram',programId=>{const id=String(programId);abortPending(id);programEpochs.set(id,(programEpochs.get(id)||0)+1);const affected=queue.stopGroup(id);for(const job of affected)controls.get(job)?.abort();const title=affected[0]?.programTitle || '선택한 방송';state.message=`${title}만 중단합니다. 다른 방송은 계속 다운로드합니다. 부분 파일은 재시도에 사용합니다.`;send();});
  handle('pauseProgram',programId=>{const id=String(programId);abortPending(id);programEpochs.set(id,(programEpochs.get(id)||0)+1);queue.pauseGroup(id);state.message='선택한 방송은 현재 회차를 끝까지 저장하고 다음 회차부터 중단합니다. 다른 방송은 계속 진행합니다.';send();});
  handle('clear',()=>{state.jobs=state.jobs.filter(j=>['대기','주소 확인','다운로드'].includes(j.status));send();});
  handle('openFolder',()=>{const folder=settings.programFolders[state.program?.id] || settings.folder;return folder?shell.openPath(folder):null;});
  handle('refreshLink',async id=>{
    const ep=state.episodes.find(x=>x.id===String(id)); if(!ep) throw Error('회차를 선택해주세요.');
    const v=await core.freshVideo(ep.id,getJSON);
    const {canceled,filePath}=await dialog.showSaveDialog(win,{defaultPath:path.join(settings.folder || app.getPath('downloads'),core.episodeFileName(ep)+'_주소.txt'),filters:[{name:'영상 주소',extensions:['txt']}]});
    if(!canceled){fs.writeFileSync(filePath,v.url+'\r\n','utf8');state.message=`${v.quality} 영상 주소 저장 완료: ${filePath}`;send();}
  });
}
app.whenReady().then(async()=>{
  if(!singleInstance)return;
  settingsFile=path.join(app.getPath('userData'),'settings.json');
  titleCacheFile=path.join(app.getPath('userData'),'official-title-cache.json');
  try{titleCache=JSON.parse(fs.readFileSync(path.join(__dirname,'official-titles.json'),'utf8'));}catch{}
  try{const saved=JSON.parse(fs.readFileSync(titleCacheFile,'utf8'));for(const [key,value] of Object.entries(saved))titleCache[key]={...value,records:official.mergeRecords(titleCache[key]?.records,value.records)};}catch{}
  try{settings=JSON.parse(fs.readFileSync(settingsFile,'utf8'));}catch{settings={};}
  settings={folder:'',concurrent:8,parallelPrograms:2,programFolders:{},completed:{},names:{},...settings};
  settings.concurrent=Math.min(8,Math.max(1,Math.floor(Number(settings.concurrent)||8)));settings.parallelPrograms=Math.min(2,Math.max(1,Math.floor(Number(settings.parallelPrograms)||2)));
  titleCoordinator=createTitleCoordinator(titleCache,fetchOfficial,()=>{try{fs.writeFileSync(titleCacheFile,JSON.stringify(titleCache));}catch{}});
  queue=new ProgrammeQueue({jobs:()=>state.jobs,limit:()=>settings.parallelPrograms,run:processJob,change:send,finish:()=>{active=false;stopping=false;state.message='대기 작업 처리가 끝났습니다. 실패·중단 항목은 다시 체크해 재시도할 수 있습니다.';send();}});
  win=new BrowserWindow({width:1600,height:1000,minWidth:1050,minHeight:650,title:'ODK 본편 다운로더',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.setMenu(null);
  view=new WebContentsView({webPreferences:{partition:'persist:odk-vod',contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.contentView.addChildView(view);layout();win.on('resize',layout);
  const navigated=()=>{const url=view.webContents.getURL();state.url=url;send();const slug=core.programSlug(url);if(slug && slug!==detectedSlug){detectedSlug=slug;loadList(url);}};
  view.webContents.on('did-navigate',navigated);view.webContents.on('did-navigate-in-page',navigated);
  view.webContents.on('did-fail-load',(_,code,description,validatedURL,isMainFrame)=>{if(isMainFrame && code!==-3){state.message=`브라우저 연결 오류: ${description}`;send();}});
  view.webContents.setWindowOpenHandler(({url})=>{if(/^https:\/\//.test(url))view.webContents.loadURL(url).catch(()=>{});return {action:'deny'};});
  register();await win.loadFile('index.html');view.webContents.loadURL(state.url).catch(e=>{state.message=e.message;send();});
  const poll=setInterval(send,2500);poll.unref();
  win.on('close',e=>{if(active){const choice=dialog.showMessageBoxSync(win,{type:'question',buttons:['계속 다운로드','중단하고 종료'],defaultId:0,cancelId:0,message:'다운로드를 중단하고 종료할까요?'});if(choice===0){e.preventDefault();return;}stopWork();}});
  win.on('closed',()=>{publisher.close();abortPending();listAbort?.abort();clearInterval(poll);if(!view.webContents.isDestroyed())view.webContents.close();});
}).catch(e=>{dialog.showErrorBox('ODK 다운로더 시작 오류',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
