const {app,BrowserWindow,ipcMain,dialog}=require('electron');
const path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process');
app.setName('EBS 연도별 업로더');
if(!app.requestSingleInstanceLock()){app.quit();return;}
let win,busy=false,menu=[],drafts={},draftFile;
const embedded=path.join(__dirname,'python','python.exe');
const py=fs.existsSync(embedded)?embedded:process.env.BROADCAST_PYTHON||path.join(app.getPath('home'),'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe');
function worker(name,data={}){
  if(!fs.existsSync(py))throw Error('설치된 Python 3.12 실행 파일을 확인해 주세요.');
  return new Promise((resolve,reject)=>{
    const child=spawn(py,['-I','-B','-X','utf8',path.join(__dirname,'worker.py'),name],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    let buffer='',response=null;
    child.on('error',()=>reject(Error('백엔드를 시작하지 못했습니다.')));
    child.stdin.on('error',()=>{});
    child.stdout.on('data',block=>{
      buffer+=block.toString('ascii');
      const rows=buffer.split('\n');buffer=rows.pop();
      for(const line of rows){
        let item;try{item=JSON.parse(line);}catch{continue;}
        if(item.progress){if(win&&!win.isDestroyed())win.webContents.send('progress',item.progress);}
        else response=item;
      }
    });
    child.on('close',code=>{
      if(code||!response)return reject(Error('로컬 처리 중 문제가 생겼습니다. 실행 환경을 확인하세요.'));
      if(response.error)reject(Error(response.error));else resolve(response.result);
    });
    child.stdin.end(JSON.stringify(data));
  });
}
function handle(name,fn){
  ipcMain.handle(name,async(event,...args)=>{
    if(event.sender!==win.webContents)return {error:'창을 확인하세요.'};
    try{return {value:await fn(...args)};}catch(e){return {error:e.message};}
  });
}
function register(){
  handle('groups',async()=>({groups:await worker('groups'),drafts}));
  handle('meta',data=>worker('meta',data));
  handle('cover',async key=>{
    const picked=await dialog.showOpenDialog(win,{title:'이 프로그램의 대표 이미지',properties:['openFile'],
      filters:[{name:'대표 이미지',extensions:['jpeg','jpg','png','webp','gif']}]});
    if(!picked.canceled)return worker('meta',{key,local: picked.filePaths[0]});
  });
  handle('boards',async()=>menu=await worker('boards'));
  handle('save',({key,title,body,board})=>{
    if(!/^[A-Za-z0-9_-]{1,80}-\d{4}$/.test(key)||typeof title!=='string'||typeof body!=='string')throw Error('저장할 내용을 확인하세요.');
    drafts[key]={title,body,board};
    fs.writeFileSync(draftFile+'.new',JSON.stringify(drafts),'utf8');fs.renameSync(draftFile+'.new',draftFile);
  });
  handle('reconcile',key=>worker('reconcile',{key}));
  handle('publish',async draft=>{
    if(busy)throw Error('이미 등록 중입니다.');
    busy=true;
    try{
      const groups=await worker('groups'),g=groups.find(i=>i.key===draft.key);
      const dest=menu.find(i=>i.key===draft.board);
      if(!g||!dest||!g.files.length||g.stamp!==draft.stamp||g.pending||g.missing)throw Error('목록을 새로고침하고 대상과 파일 수를 확인하세요.');
      if(!draft.title.trim()||!draft.body.trim()||!draft.image)throw Error('제목과 본문, 이미지를 확인하세요.');
      const info=[draft.title,dest.label,'','첨부 '+g.files.length+'편 · '+(g.bytes/1073741824).toFixed(2)+' GB · 대표 이미지 1장',
        '해당 연도 작업 중 건너뜀 '+g.skipped+'편','', '확인된 영상과 대표 이미지, 소개를 H-DISK에 전송하고 게시합니다. 배포할 권한이 있는 자료만 등록하세요.', '', '게시 후 File7 백업이 완료된 영상부터 원본을 휴지통 없이 영구 삭제합니다.'].join('\n');
      const {response}=await dialog.showMessageBox(win,{type:'question',title:'EBS 연도별 업로더',message:'H-DISK에 이 글을 등록할까요?',detail:info,
        buttons:['취소','전송 및 게시'],defaultId:0,cancelId:0});
      if(response!==1)return null;
      return await worker('publish',{...draft,label:dest.label,confirmed:true});
    }finally{busy=false;}
  });
}
app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
app.whenReady().then(async()=>{
  draftFile=path.join(app.getPath('userData'),'drafts.json');
  if(fs.existsSync(draftFile))drafts=JSON.parse(fs.readFileSync(draftFile,'utf8'));
  register();
  win=new BrowserWindow({width:1120,height:800,minWidth:940,minHeight:620,backgroundColor:'#f2f5fa',
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.on('close',e=>{if(busy){e.preventDefault();dialog.showMessageBox(win,{message:'등록을 마치고 결과를 확인한 후 종료하세요.'});}});
  await win.loadFile(path.join(__dirname,'index.html'));
}).catch(e=>{dialog.showErrorBox('EBS 업로더',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
