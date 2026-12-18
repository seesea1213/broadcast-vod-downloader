const {app, BrowserWindow, ipcMain, dialog, shell} = require('electron');
const fs = require('node:fs'), path = require('node:path'), {spawn} = require('node:child_process');
const core = require('./core.cjs');
const {runProcess}=require('./process-runner.cjs');
const {createStatePublisher}=require('./state-updates.cjs');
const {OperaBridge}=require('./bridge.cjs');
const {ProgrammeQueue}=require('./queue.cjs');
const {cleanupEpisodeTemps}=require('./temp-files.cjs');
const {prepareWorkspace,cleanupWorkspace,paths:workspacePaths,ensureMP4}=require('./workspace.cjs');
app.setName('SBS 무료 회차 다운로더');
const singleInstance=app.requestSingleInstanceLock();if(!singleInstance)app.quit();
app.on('second-instance',()=>{if(win&&!win.isDestroyed()){if(win.isMinimized())win.restore();win.focus();}});
let win, bridge, settings, settingsFile, listAbort, queue, active = false, stopping = false;
const controls=new Map();let enqueueEpoch=0;const programEpochs=new Map();
let state = {url:'https://allvod.sbs.co.kr/free', program:null, episodes:[], jobs:[], message:'Opera에서 프로그램을 선택한 뒤 현재 프로그램 전체 회차를 눌러주세요.', listing:false, active:false};
function save() { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); }
function snapshot(){return {...state,settings:{folder:settings.folder,concurrent:settings.concurrent,parallelPrograms:settings.parallelPrograms,programFolders:settings.programFolders},active,runningCount:queue?.tasks.size || 0,connected:bridge?.connected || false};}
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
    state.url=url;state.program=program;state.episodes=episodes;state.catalogRevision=(state.catalogRevision||0)+1;
    state.message=`${program.title} · 무료 ${episodes.length}회차 목록 완료. 다른 프로그램은 목록 버튼을 눌러 불러오세요.`;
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
async function processJob(job) {
      const controller=new AbortController();controls.set(job,controller);
      try {
        if(job.cancelRequested || stopping){job.status='중단';return;}
        const {yt,ff} = binaries();
        const workspace=await prepareWorkspace(job.folder,job.id);job.working=workspace.working;job.template=workspace.template;
        if(controller.signal.aborted)throw Error('사용자 중단');
        job.status = '주소 확인'; job.detail = '지금 유효한 전체 영상 주소를 요청합니다.'; send();
        const video = await core.freshVideo(job.id, url=>getJSON(url,controller.signal));
        if (controller.signal.aborted || job.cancelRequested || stopping) { job.status='중단'; return; }
        job.quality=video.quality;job.status='다운로드'; job.detail=`${video.quality} · 최대 ${settings.concurrent}개 조각 병렬 · 순서대로 병합·정리`; send();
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
function stopWork(){enqueueEpoch++;stopping=true;queue.stop();for(const controller of controls.values())controller.abort();}
function register() {
  const handle = (name, fn) => ipcMain.handle('sbs:'+name, async (_, ...args) => {try{return await fn(...args);}catch(e){return {error:e.message};}});
  handle('state',()=>snapshot());
  handle('navigate',input=>openOpera(input));
  handle('extensions',()=>openOpera(state.url,true));
  handle('extensionFolder',()=>{const folder=path.join(path.dirname(process.execPath),'opera-extension');return shell.openPath(fs.existsSync(folder)?folder:path.join(__dirname,'opera-extension'));});
  handle('list',loadList);
  handle('cancelList',()=>listAbort?.abort());
  handle('folder',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory'],defaultPath:settings.folder}); if(!r.canceled){settings.folder=r.filePaths[0];save();send();}});
  handle('programFolder',async()=>{if(!state.program)throw Error('먼저 방송의 회차 목록을 불러와주세요.');const program={...state.program};const r=await dialog.showOpenDialog(win,{title:program.title+' 저장 폴더',properties:['openDirectory','createDirectory'],defaultPath:settings.programFolders[program.id] || settings.folder});if(!r.canceled){settings.programFolders[program.id]=r.filePaths[0];save();send();}});
  handle('ffmpeg',async()=>{const r=await dialog.showOpenDialog(win,{filters:[{name:'FFmpeg',extensions:['exe']}],properties:['openFile']});if(!r.canceled){settings.ffmpeg=r.filePaths[0];save();send();}});
  handle('start', async (ids, concurrent, parallelPrograms) => {
    if(stopping)throw Error('현재 작업이 중단될 때까지 기다려주세요.');
    const epoch=enqueueEpoch,program=state.program&&{...state.program},episodes=[...state.episodes],programEpoch=programEpochs.get(program?.id)||0;
    if(!program)throw Error('먼저 목록 버튼으로 프로그램 회차를 불러와주세요.');
    const folder=settings.programFolders[program.id] || settings.folder;
    if (!folder) throw Error('저장 폴더를 먼저 선택해주세요.');
    if (!Array.isArray(ids) || !ids.length) throw Error('다운로드할 회차를 체크해주세요.');
    const {yt,ff}=binaries(); if(!yt) throw Error('bin/yt-dlp.exe 파일을 찾지 못했습니다. ZIP 전체를 풀어주세요.'); if(!ff) throw Error('FFmpeg 선택 버튼으로 ffmpeg.exe를 지정해주세요.');
    await fs.promises.mkdir(folder,{recursive:true});
    if(epoch!==enqueueEpoch||programEpoch!==(programEpochs.get(program.id)||0))return;
    settings.concurrent=Math.min(8,Math.max(1,Math.floor(Number(concurrent)||8)));settings.parallelPrograms=Math.min(2,Math.max(1,Math.floor(Number(parallelPrograms)||2))); save();
    let count=0,skip=0;
    for (const id of ids.map(String)) {
      const ep=episodes.find(x=>x.id===id); if(!ep) continue;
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
  handle('stop',()=>{state.message='전체 다운로드 중단 중입니다. 조각과 이어받기 기록은 보존합니다.';stopWork();send();});
  handle('stopProgram',programId=>{programEpochs.set(String(programId),(programEpochs.get(String(programId))||0)+1);const affected=queue.stopGroup(String(programId));for(const job of affected)controls.get(job)?.abort();const title=affected[0]?.programTitle || '선택한 방송';state.message=`${title}만 중단합니다. 다른 방송은 계속 다운로드합니다. 이 회차의 조각과 이어받기 기록은 보존합니다.`;send();});
  handle('pauseProgram',programId=>{programEpochs.set(String(programId),(programEpochs.get(String(programId))||0)+1);queue.pauseGroup(String(programId));state.message='선택한 방송은 현재 회차를 끝까지 저장하고 다음 회차부터 중단합니다. 다른 방송은 계속 진행합니다.';send();});
  handle('clear',()=>{state.jobs=state.jobs.filter(j=>['대기','주소 확인','다운로드'].includes(j.status));send();});
  handle('openFolder',()=>{const folder=settings.programFolders[state.program?.id] || settings.folder;return folder?shell.openPath(folder):null;});
  handle('refreshLink',async id=>{
    const ep=state.episodes.find(x=>x.id===String(id)); if(!ep) throw Error('회차를 선택해주세요.');
    const v=await core.freshVideo(ep.id,getJSON);
    const {canceled,filePath}=await dialog.showSaveDialog(win,{defaultPath:path.join(settings.folder || app.getPath('downloads'),core.cleanName(ep.title)+'_주소.txt'),filters:[{name:'영상 주소',extensions:['txt']}]});
    if(!canceled){fs.writeFileSync(filePath,v.url+'\r\n','utf8');state.message=`${v.quality} 영상 주소 저장 완료: ${filePath}`;send();}
  });
}
app.whenReady().then(async()=>{
  if(!singleInstance)return;
  settingsFile=path.join(app.getPath('userData'),'settings.json');
  try{settings=JSON.parse(fs.readFileSync(settingsFile,'utf8'));}catch{settings={};}
  settings={folder:'',concurrent:8,parallelPrograms:2,programFolders:{},completed:{},names:{},...settings};
  if(!settings.fragmentWindowVersion){settings.concurrent=8;settings.fragmentWindowVersion=1;}
  settings.concurrent=Math.min(8,Math.max(1,Math.floor(Number(settings.concurrent)||8)));settings.parallelPrograms=Math.min(2,Math.max(1,Math.floor(Number(settings.parallelPrograms)||2)));
  queue=new ProgrammeQueue({jobs:()=>state.jobs,limit:()=>settings.parallelPrograms,run:processJob,change:send,finish:()=>{active=false;stopping=false;state.message='대기 작업 처리가 끝났습니다. 실패·중단 항목은 다시 체크해 재시도할 수 있습니다.';send();}});
  win=new BrowserWindow({width:1000,height:950,minWidth:780,minHeight:650,title:'SBS Opera 무료 회차 다운로더',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.setMenu(null);
  bridge=new OperaBridge();
  await bridge.start();register();win.loadFile('index.html');
  const poll=setInterval(send,2500);poll.unref();
  win.on('close',e=>{if(active){const choice=dialog.showMessageBoxSync(win,{type:'question',buttons:['계속 다운로드','중단하고 종료'],defaultId:0,cancelId:0,message:'다운로드를 중단하고 종료할까요?'});if(choice===0){e.preventDefault();return;}stopWork();}});
  win.on('closed',()=>{publisher.close();listAbort?.abort();clearInterval(poll);bridge.close();});
}).catch(e=>{dialog.showErrorBox('SBS 다운로더 시작 오류',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
