const {app, BrowserWindow, ipcMain, dialog, shell} = require('electron');
const fs = require('node:fs'), path = require('node:path'), {spawn} = require('node:child_process');
const core = require('./core.cjs');
const {runProcess}=require('./process-runner.cjs');
const {createStatePublisher}=require('./state-updates.cjs');
const {OperaBridge}=require('./bridge.cjs');
const {MediaRelay}=require('./media-relay.cjs');
const {createCatalogReader}=require('./catalog.cjs');
const {ProgrammeQueue}=require('./queue.cjs');
app.setName('MBC 회차 다운로더');
let win, bridge, settings, settingsFile, listAbort, queue, active = false, stopping = false, detectedSlug='';
const controls=new Map();let enqueueEpoch=0;const programEpochs=new Map();
let state = {url:'https://www.imbc.com/', program:null, episodes:[], jobs:[], message:'Opera 열기를 눌러 MBC를 열고, 필요하면 Opera의 한국 VPN을 켜주세요.', listing:false, active:false};
function save() { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); }
function snapshot(){return {...state,settings:{folder:settings.folder,concurrent:settings.concurrent,parallelPrograms:settings.parallelPrograms,programFolders:settings.programFolders},active,runningCount:queue?.tasks.size || 0,connected:bridge?.connected || false,extensionVersion:bridge?.extensionVersion||''};}
const publisher=createStatePublisher(()=>{if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed()){try{win.webContents.send('mbc:state',snapshot());}catch{}}});
function send() {publisher.notify();}
const getJSON=(url,signal)=>bridge.requestJSON(url,signal);
const getText=(url,signal)=>bridge.requestText(url,signal);
async function loadList() {
  if(state.listing)return;
  listAbort=new AbortController();state.listing=true;state.episodes=[];state.message='MBC 공개 프로그램·회차 정보를 확인합니다.';send();
  try {
    const catalog=createCatalogReader(bridge);
    state.program=await core.discover(state.url,(url)=>catalog.json(url,listAbort.signal),(url)=>catalog.text(url,listAbort.signal));
    state.episodes=await core.listAll(state.program,catalog.json,(rows,total)=>{state.episodes=rows;state.message=`${state.program.title} · 전체 ${total}건 중 ${rows.length}건 · 더보기 자동 로딩 중`;send();},listAbort.signal);
    state.message=`${state.program.title} · ${state.episodes.length}회차 목록 완료. 다운로드 직전에 Opera에서 새 주소를 요청합니다.`;
  }catch(e){state.message=listAbort.signal.aborted?'목록 불러오기를 중단했습니다.':e.message;}
  finally{state.listing=false;listAbort=null;send();}
}
function operaPath() {
  return [settings.opera,path.join(process.env.LOCALAPPDATA||'','Programs/Opera/opera.exe'),path.join(process.env.LOCALAPPDATA||'','Programs/Opera/launcher.exe'),path.join(process.env.ProgramFiles||'C:/Program Files','Opera/opera.exe'),path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Opera/opera.exe')].find(p=>p && fs.existsSync(p));
}
async function openOpera(target=state.url,extensions=false) {
  let exe=operaPath();
  if(!exe){const r=await dialog.showOpenDialog(win,{title:'Opera의 opera.exe 또는 launcher.exe를 선택해주세요.',properties:['openFile'],filters:[{name:'Opera',extensions:['exe']}]});if(r.canceled)return;exe=r.filePaths[0];settings.opera=exe;save();}
  const u=new URL(target);if(!/^https:$/.test(u.protocol) || !/(^|\.)imbc\.com$/.test(u.hostname))throw Error('MBC의 https 주소를 입력해주세요.');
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
      let relay;
      try {
        if(job.cancelRequested || stopping){job.status='중단';return;}
        const {yt,ff} = binaries();
        job.status = '주소 확인'; job.detail = '지금 유효한 전체 영상 주소를 요청합니다.'; send();
        const video = await core.freshVideo(job,url=>getText(url,controller.signal),url=>getJSON(url,controller.signal));
        if (controller.signal.aborted || job.cancelRequested || stopping) { job.status='중단'; return; }
        if(!bridge.mediaRelay)throw Error('MBC 연동 확장 v0.1.1을 설치/새로고침하고 MBC 페이지를 새로고침해주세요.');
        relay=new MediaRelay(bridge,controller.signal);
        const localURL=await relay.start(video.url);
        job.quality=video.quality;job.status='다운로드'; job.detail=`${video.quality} · Opera 연결 경로 · ${settings.concurrent}개 조각 병렬 다운로드`; send();
        try{await run(yt, core.downloadArgs(localURL, job.template, ff, settings.concurrent), job,controller.signal);}
        catch(e){throw Error(relay.lastError||e.message);}
        if(controller.signal.aborted || job.cancelRequested)throw Error('사용자 중단');
        const finalFile = job.final;
        if (!fs.existsSync(job.working) || !fs.statSync(job.working).size) throw Error('MP4 파일 생성이 완료되지 않았습니다.');
        if (fs.existsSync(finalFile)) throw Error('같은 이름의 파일이 이미 있습니다. 기존 파일은 유지했습니다.');
        fs.renameSync(job.working, finalFile);
        job.status='완료'; job.detail=`${video.quality} · ${finalFile}`;
        settings.completed[job.id] = finalFile; save();
      } catch (e) {job.status=controller.signal.aborted || job.cancelRequested || stopping ? '중단' : '실패'; job.detail=e.message;}
      finally{relay?.close();controls.delete(job);}
      send();
}
function work(){if(!active){active=true;stopping=false;}queue.start();send();}
function stopWork(){enqueueEpoch++;stopping=true;queue.stop();for(const controller of controls.values())controller.abort();}
function register() {
  const handle = (name, fn) => ipcMain.handle('mbc:'+name, async (_, ...args) => {try{return await fn(...args);}catch(e){return {error:e.message};}});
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
    const epoch=enqueueEpoch;
    const program=state.program && {...state.program}, episodes=state.episodes.map(e=>({...e}));
    const programEpoch=programEpochs.get(program?.id)||0;
    const folder=settings.programFolders[program?.id] || settings.folder;
    if (!folder) throw Error('저장 폴더를 먼저 선택해주세요.');
    if (!Array.isArray(ids) || !ids.length) throw Error('다운로드할 회차를 체크해주세요.');
    const {yt,ff}=binaries(); if(!yt) throw Error('bin/yt-dlp.exe 파일을 찾지 못했습니다. ZIP 전체를 풀어주세요.'); if(!ff) throw Error('FFmpeg 선택 버튼으로 ffmpeg.exe를 지정해주세요.');
    await fs.promises.mkdir(folder,{recursive:true});
    if(epoch!==enqueueEpoch || programEpoch!==(programEpochs.get(program?.id)||0))return;
    settings.concurrent=Math.max(1,Math.floor(Number(concurrent)||8));settings.parallelPrograms=Math.max(1,Math.floor(Number(parallelPrograms)||2)); save();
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
      state.jobs.push({...ep,programId:program.id,programTitle:program.title,status:'대기',detail:'',folder,final,working:path.join(folder,`.mbc-${id}.mp4`),template:path.join(folder,`.mbc-${id}.%(ext)s`)}); count++;
    }
    save(); state.message=`${count}건 추가${skip ? ` · 기존 완료 파일 ${skip}건 건너뜀` : ''}`;send();work();
  });
  handle('stop',()=>{state.message='전체 다운로드 중단 중입니다. 부분 파일은 재시도에 사용합니다.';stopWork();send();});
  handle('stopProgram',programId=>{programEpochs.set(String(programId),(programEpochs.get(String(programId))||0)+1);const affected=queue.stopGroup(String(programId));for(const job of affected)controls.get(job)?.abort();const title=affected[0]?.programTitle || '선택한 방송';state.message=`${title}만 중단합니다. 다른 방송은 계속 다운로드합니다. 부분 파일은 재시도에 사용합니다.`;send();});
  handle('pauseProgram',programId=>{programEpochs.set(String(programId),(programEpochs.get(String(programId))||0)+1);queue.pauseGroup(String(programId));state.message='선택한 방송은 현재 회차를 끝까지 저장하고 다음 회차부터 중단합니다. 다른 방송은 계속 진행합니다.';send();});
  handle('clear',()=>{state.jobs=state.jobs.filter(j=>['대기','주소 확인','다운로드'].includes(j.status));send();});
  handle('openFolder',()=>{const folder=settings.programFolders[state.program?.id] || settings.folder;return folder?shell.openPath(folder):null;});
  handle('refreshLink',async id=>{
    const ep=state.episodes.find(x=>x.id===String(id)); if(!ep) throw Error('회차를 선택해주세요.');
    const v=await core.freshVideo(ep,getText,getJSON);
    const {canceled,filePath}=await dialog.showSaveDialog(win,{defaultPath:path.join(settings.folder || app.getPath('downloads'),core.cleanName(ep.title)+'_주소.txt'),filters:[{name:'영상 주소',extensions:['txt']}]});
    if(!canceled){fs.writeFileSync(filePath,v.url+'\r\n','utf8');state.message=`${v.quality} 영상 주소 저장 완료: ${filePath}`;send();}
  });
}
app.whenReady().then(async()=>{
  settingsFile=path.join(app.getPath('userData'),'settings.json');
  try{settings=JSON.parse(fs.readFileSync(settingsFile,'utf8'));}catch{settings={};}
  settings={folder:'',concurrent:8,parallelPrograms:2,programFolders:{},completed:{},names:{},...settings};
  queue=new ProgrammeQueue({jobs:()=>state.jobs,limit:()=>settings.parallelPrograms,run:processJob,change:send,finish:()=>{active=false;stopping=false;state.message='대기 작업 처리가 끝났습니다. 실패·중단 항목은 다시 체크해 재시도할 수 있습니다.';send();}});
  win=new BrowserWindow({width:1000,height:950,minWidth:780,minHeight:650,title:'MBC Opera 회차 다운로더',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.setMenu(null);
  bridge=new OperaBridge(page=>{
    const changed=state.url!==page;state.url=page;if(changed)send();
    const slug=core.programSlug(page);
    if(slug && slug!==detectedSlug && !state.listing){detectedSlug=slug;loadList();}
  });
  await bridge.start();register();win.loadFile('index.html');
  const poll=setInterval(send,2500);poll.unref();
  win.on('close',e=>{if(active){const choice=dialog.showMessageBoxSync(win,{type:'question',buttons:['계속 다운로드','중단하고 종료'],defaultId:0,cancelId:0,message:'다운로드를 중단하고 종료할까요?'});if(choice===0){e.preventDefault();return;}stopWork();}});
  win.on('closed',()=>{publisher.close();listAbort?.abort();clearInterval(poll);bridge.close();});
}).catch(e=>{dialog.showErrorBox('MBC 다운로더 시작 오류',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
