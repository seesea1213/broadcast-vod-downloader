const {app,BrowserWindow,ipcMain,dialog,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const core=require('./core.cjs'),auto=require('./official.cjs');
const {createStatePublisher}=require('./state-updates.cjs');
const {OperaBridge,mbcPage}=require('./bridge.cjs');
const {createCatalogReader}=require('./catalog.cjs');
const {ProgrammeQueue}=require('./queue.cjs');
app.setName('MBC 회차 다운로더');
if(!app.requestSingleInstanceLock()){app.quit();return;}
app.on('second-instance',()=>{if(win){win.restore();win.focus();}});
let win,bridge,settings,settingsFile,queue,listAbort,downloads,ff,revision=0;
const controls=new Map();
const stopping=new Set();
const state={url:'https://www.imbc.com/broad/tv/ent/',program:null,episodes:[],jobs:[],listing:false,
  message:'Opera에서 로그인하고 원하는 프로그램의 다시보기 페이지를 여세요.'};
function save(){
  auto.saveJSON(settingsFile,{...settings,jobs:state.jobs,program:state.program,episodes:state.episodes});
}
function snapshot(){
  const folder=state.program?auto.rootPath(state.program,settings):settings.folder;
  return {...state,revision,folder,connected:bridge.connected,qualityMode:settings.qualityMode,qualitySelection:!!bridge.qualitySelection,
    ready:bridge.connected&&bridge.official&&(settings.qualityMode==='auto'||bridge.qualitySelection),
    extensionVersion:bridge.extensionVersion,active:queue.running,parallel:settings.parallelPrograms,
    jobs:state.jobs.map(({id,programId,programTitle,title,date,year,status,detail,stopAfterCurrent,yearHeld})=>
      ({id,programId,programTitle,title,date,year,status:yearHeld&&status==='중단'?'보류':status,detail,stopAfterCurrent}))};
}
const publisher=createStatePublisher(()=>{if(win&&!win.isDestroyed())win.webContents.send('mbc:state',snapshot());});
function send(){publisher.notify();}
function message(text){state.message=text;send();}
function markSaved(){
  const files=new Set();
  let published=new Set();
  try{published=auto.publishedEpisodes();}catch(e){state.message=e.message;}
  if(fs.existsSync(downloads)){
    for(const entry of fs.readdirSync(downloads,{withFileTypes:true})){
      if(!entry.isFile()||!entry.name.toLowerCase().endsWith('.mp4'))continue;
      const id=entry.name.match(/_(\d{15,24})(?:_|\.)/)?.[1];
      if(id&&auto.present(path.join(downloads,entry.name)))files.add(id);
    }
  }
  for(const ep of state.episodes){
    ep.saved=published.has(ep.id)||auto.present(settings.completed[ep.id])||files.has(ep.id);
  }
}
async function loadList(input){
  if(state.listing)return;
  const url=String(input||state.url).trim();
  if(!core.programSlug(url)||!mbcPage(url))throw Error('MBC 프로그램 또는 다시보기 주소를 열어주세요.');
  listAbort=new AbortController();
  const {signal}=listAbort;
  state.listing=true;message('공개 회차 목록을 확인합니다.');
  try{
    const catalog=createCatalogReader(bridge);
    const program=await core.discover(url,u=>catalog.json(u,signal),u=>catalog.text(u,signal));
    let expected=0;
    const rows=await core.listAll(program,catalog.json,(rows,total)=>{
      expected=Math.max(expected,total||0);
      message(program.title+' · '+rows.length+' / '+total+'건 조회 중');
    },signal);
    signal.throwIfAborted();
    if(!rows.length||rows.length<expected||rows.some(e=>e.parentCode!==program.id))
      throw Error('전체 방송 목록을 확인하지 못했습니다. 이전 목록을 유지합니다.');
    state.program=program;state.episodes=auto.sortRows(rows);markSaved();
    state.url=url;revision++;save();
    message(program.title+' · '+rows.length+'건 · 가장 오래된 방송부터 정렬했습니다.');
  }catch(e){message(signal.aborted?'목록 조회를 취소했습니다.':e.message);}
  finally{state.listing=false;listAbort=null;send();}
}
function operaPath() {
  return [settings.opera,path.join(process.env.LOCALAPPDATA||'','Programs/Opera/opera.exe'),path.join(process.env.LOCALAPPDATA||'','Programs/Opera/launcher.exe'),path.join(process.env.ProgramFiles||'C:/Program Files','Opera/opera.exe'),path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Opera/opera.exe')].find(p=>p && fs.existsSync(p));
}
async function openOpera(target=state.url,extensions=false) {
  let exe=operaPath();
  if(!exe){const r=await dialog.showOpenDialog(win,{title:'Opera의 opera.exe 또는 launcher.exe를 선택해주세요.',properties:['openFile'],filters:[{name:'Opera',extensions:['exe']}]});if(r.canceled)return;exe=r.filePaths[0];settings.opera=exe;save();}
  const u=new URL(target);if(!/^https:$/.test(u.protocol) || !/(^|\.)imbc\.com$/.test(u.hostname))throw Error('MBC의 https 주소를 입력해주세요.');
  const url=extensions?'opera://extensions':bridge.connectionURL(u.href).replace('/mbc-connect#','/mbc-official-connect#');
  await new Promise((resolve,reject)=>{const p=spawn(exe,[url],{detached:true,stdio:'ignore',windowsHide:false});p.once('error',reject);p.once('spawn',()=>{p.unref();resolve();});});
}

async function run(job){
  const controller=new AbortController();
  controls.set(job,controller);
  try{
    if(job.cancelRequested){job.status='중단';return;}
    await auto.runOfficial(job,{bridge,qualityMode:settings.qualityMode,signal:controller.signal,save,change:send,ff,downloads});
    if(job.status==='완료')settings.completed[job.id]=job.final;
  }catch(e){
    job.status=controller.signal.aborted||job.cancelRequested?'중단':'확인 필요';
    job.detail=job.status==='중단'?'재개 시 Opera 전송 상태를 확인합니다.':e.message;
    queue.pauseGroup(job.programId);
    if(job.status==='확인 필요')message(job.programTitle+' · '+job.detail);
  }finally{controls.delete(job);persist();}
}
function persist(){
  try{save();}catch(e){queue.stop();message('작업 기록 저장 실패 · '+e.message);}
  send();
}
function ensureReady(){
  if(!bridge.connected||!bridge.official)throw Error('MBC 확장 0.2.1을 설치한 후 Opera 연결을 눌러주세요.');
  if(settings.qualityMode!=='auto'&&!bridge.qualitySelection)throw Error('선택한 화질로 받으려면 MBC Opera 확장 0.2.1을 연결하세요.');
  if(!fs.existsSync(ff))throw Error('FFmpeg가 없습니다. ZIP 전체를 풀어주세요.');
}
function enqueue(ids,programId){
  ensureReady();
  const {program,episodes}=state;
  if(state.listing||!program||programId!==program.id)throw Error('현재 프로그램 목록을 확인하세요.');
  const folder=auto.rootPath(program,settings);
  if(!folder)throw Error('기본 저장 폴더를 선택하세요.');
  if(stopping.has(programId)||[...queue.tasks.keys()].some(j=>j.programId===programId&&(j.stopAfterCurrent||j.cancelRequested)))
    throw Error('중단 처리가 끝난 뒤 다시 선택하세요.');
  const {added,resumed}=auto.queueSelection(state.jobs,episodes,program,ids,folder,settings,auto.publishedEpisodes());
  if(!added&&!resumed)throw Error('추가하거나 재개할 회차가 없습니다. 완료 파일과 기존 작업을 확인하세요.');
  save();queue.start();message(program.title+' · '+[added&&added+'편 추가',resumed&&resumed+'편 재개'].filter(Boolean).join(' · '));
}
async function stopProgram(id){
  if(stopping.has(id))return;
  stopping.add(id);
  try{await pauseTransfers(id);}finally{stopping.delete(id);send();}
}
async function pauseTransfers(id){
  const jobs=queue.stopGroup(id);
  for(const job of jobs)controls.get(job)?.abort();
  persist();
  for(const j of jobs.filter(j=>j.downloadId!=null&&j.status!=='완료')){
    try{await bridge.officialTask(j,'pause');}
    catch{message('추가 요청을 중단했습니다. 진행 중인 파일은 Opera에서 확인하세요.');}
  }
}
function register(){
  const handle=(name,fn)=>ipcMain.handle('mbc:'+name,async(_, ...args)=>{
    try{return await fn(...args);}catch(e){message(e.message);return {error:e.message};}
  });
  handle('state',snapshot);
  handle('navigate',input=>openOpera(input||state.url));
  handle('extensions',()=>openOpera('https://www.imbc.com/',true));
  handle('extensionFolder',()=>{
    const folder=path.join(path.dirname(process.execPath),'opera-extension');
    return shell.openPath(fs.existsSync(folder)?folder:path.join(__dirname,'opera-extension'));
  });
  handle('list',loadList);
  handle('cancelList',()=>listAbort?.abort());
  for(const name of ['folder','programFolder'])handle(name,async()=>{
    const p=name==='programFolder'?state.program:null;
    if(name==='programFolder'&&!p)throw Error('먼저 프로그램을 불러오세요.');
    const result=await dialog.showOpenDialog(win,{title:p?p.title+' 전용 폴더 (바로 아래에 연도별 저장)':'기본 폴더 (프로그램별 하위 폴더 생성)',
      properties:['openDirectory','createDirectory'],defaultPath:(p&&settings.programFolders[p.id])||settings.folder||downloads});
    if(!result.canceled){
      if(p)settings.programFolders[p.id]=result.filePaths[0];
      else settings.folder=result.filePaths[0];
      save();message('새로 추가하는 회차부터 적용됩니다. 방송 전용 폴더가 우선합니다.');
    }
  });
  handle('openFolder',async id=>{
    const dir=state.jobs.find(j=>j.programId===id)?.folder||snapshot().folder;
    if(!dir)throw Error('저장 폴더를 지정하세요.');
    fs.mkdirSync(dir,{recursive:true});const error=await shell.openPath(dir);if(error)throw Error(error);
  });
  handle('start',enqueue);
  handle('qualityMode',mode=>{
    if(mode!=='auto'&&bridge.connected&&!bridge.qualitySelection)throw Error('연동 안내에서 MBC Opera 확장 0.2.1로 업데이트하세요.');
    auto.selectQuality(settings,state.jobs,mode);
    save();message('모든 방송 · 다음 새 전송부터 '+auto.qualityModes[mode]+' 적용 · 진행 중인 전송은 유지됩니다.');
    return mode;
  });
  handle('parallel',n=>{settings.parallelPrograms=n===2?2:1;save();if(queue.running)queue.pump();send();});
  handle('pauseProgram',id=>{queue.pauseGroup(id);persist();message('현재 회차를 완료한 후 멈춥니다.');});
  handle('stopProgram',stopProgram);
  handle('holdYear',(id,year)=>{
    const count=queue.holdYear(id,year);
    if(!count)throw Error('이 연도에 대기 중인 회차가 없습니다.');
    state.message=year+'년 대기 '+count+'편 보류 · 진행 중인 전송은 계속됩니다.';
    persist();
  });
  handle('resume',(id,year,heldOnly=false)=>{
    ensureReady();
    if(stopping.has(id))throw Error('이 방송의 중단 처리 중입니다.');
    const targets=queue.resumeCandidates(id,year,heldOnly);
    const count=auto.resumeJobs(targets,id,{year,published:auto.publishedEpisodes()});
    save();send();
    if(!count)throw Error('재개할 회차가 없습니다.');
    state.message=(year?year+'년':'전체 연도')+' · '+count+'편 재개';
    queue.start();send();
  });
  handle('clear',id=>{
    if(state.jobs.some(j=>j.programId===id&&(queue.tasks.has(j)||j.status==='대기')))throw Error('방송을 먼저 중단하세요.');
    if(dialog.showMessageBoxSync(win,{message:'이 방송의 작업 목록을 비울까요?',detail:'저장한 영상과 완료 기록은 유지됩니다. 진행 중인 전송은 Opera에서 확인하세요.',
      buttons:['취소','목록 비우기'],defaultId:0,cancelId:0})===1){
      state.jobs=state.jobs.filter(j=>j.programId!==id);markSaved();revision++;save();send();
    }
  });
}
app.whenReady().then(async()=>{
  downloads=app.getPath('downloads');ff=path.join(__dirname,'bin','ffmpeg.exe');
  settingsFile=path.join(app.getPath('userData'),'official-v2.json');
  const legacy=path.join(app.getPath('userData'),'settings.json');
  const stored=fs.existsSync(settingsFile)?JSON.parse(fs.readFileSync(settingsFile,'utf8')):{};
  const old=!fs.existsSync(settingsFile)&&fs.existsSync(legacy)?JSON.parse(fs.readFileSync(legacy,'utf8')):{};
  settings={folder:old.folder||'',opera:old.opera,programFolders:old.programFolders||{},completed:old.completed||{},names:{},parallelPrograms:1,...stored};
  if(typeof settings.qualityMode!=='string'||!Object.hasOwn(auto.qualityModes,settings.qualityMode))settings.qualityMode='auto';
  state.program=stored.program||null;state.episodes=stored.episodes||[];state.jobs=auto.restore(stored.jobs||[]);
  markSaved();
  delete settings.episodes;delete settings.jobs;delete settings.program;
  if(state.jobs.some(j=>j.status==='중단'))state.message='Opera 연결 후 오른쪽에서 원하는 연도의 ‘이 연도만 재개’를 누르세요.';
  queue=new ProgrammeQueue({jobs:()=>state.jobs,limit:()=>settings.parallelPrograms,run,change:send,finish:persist});
  bridge=new OperaBridge(url=>{
    if(core.programSlug(url)&&url!==state.url){state.url=url;send();}
  });
  await bridge.start();register();
  win=new BrowserWindow({width:1180,height:840,minWidth:930,minHeight:655,title:'MBC 연도별 다운로더',
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.setMenu(null);await win.loadFile('index.html');
  const poll=setInterval(send,3000);poll.unref();
  win.on('close',e=>{
    if(queue.running){
      const choice=dialog.showMessageBoxSync(win,{buttons:['계속 받기','작업 기록 후 종료'],defaultId:0,cancelId:0,
        message:'작업을 중단하고 종료할까요?',detail:'시작된 Opera 전송은 계속될 수 있습니다. 다음 실행에서 재개하면 파일을 확인합니다.'});
      if(!choice){e.preventDefault();return;}
      queue.stop();for(const ctl of controls.values())ctl.abort();
    }
    save();
  });
  win.on('closed',()=>{publisher.close();listAbort?.abort();clearInterval(poll);bridge.close();});
}).catch(e=>{dialog.showErrorBox('MBC 시작 오류',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
