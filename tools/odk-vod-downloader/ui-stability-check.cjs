const {app,BrowserWindow,ipcMain}=require('electron'),path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const report={checks:[]};
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 let win;
 try{
  for(const channel of ['odk']){
   const root=path.resolve(__dirname,'../'+channel+'-vod-downloader'),calls=[];
   const episodes=Array.from({length:1500},(_,i)=>({id:String(i),title:i+'회 제목 — 이야기',number:i,date:'2026-12-15'}));
   const state={url:channel==='sbs'?'https://programs.sbs.co.kr/culture/test/main':'https://program.imbc.com/pdnote',program:{id:'P',title:'방송'},episodes,jobs:episodes.slice(0,1200).map((ep,i)=>({...ep,programId:'P',programTitle:'방송',folder:'C:/downloads',status:i<2?'다운로드':'대기',detail:'시작'})),settings:{folder:'C:/downloads',programFolders:{},concurrent:8,parallelPrograms:2},active:true,connected:true,message:'',listing:false};
   ipcMain.handle(channel+':state',()=>state);ipcMain.handle(channel+':stopProgram',(_,id)=>{calls.push(id);return {};});
   win=new BrowserWindow({show:false,webPreferences:{preload:path.join(root,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
   await win.loadFile(path.join(root,'index.html'));
   const result=await win.webContents.executeJavaScript(`(async()=>{
    for(let n=0;n<100&&!document.querySelector('.job');n++)await new Promise(r=>setTimeout(r,20));
    const first=document.querySelector('.job');if(!first)throw Error('Initial renderer did not load');
    document.querySelector('.episode input').click();
    for(let n=0;n<200;n++)render({...state,jobs:state.jobs.map((job,i)=>i===0?{...job,detail:'진행 '+n}:job)});
    const reused=document.querySelector('.job')===first,rows=document.querySelectorAll('.job').length,selection=document.querySelector('.episode input').checked;
    document.querySelector('.job-actions button:last-child').click();await new Promise(r=>setTimeout(r,50));
    render({...state,jobs:[]});return {reused,rows,selection,remaining:document.querySelectorAll('.job').length,cached:jobRows.size};
   })()`);
   assert.deepEqual(result,{reused:true,rows:1200,selection:true,remaining:0,cached:0});assert.deepEqual(calls,['P']);
   report.checks.push({app:channel,episodes:1500,jobs:1200,updates:200,nodeReuse:'PASS',clearReleasesRows:'PASS',selectionAndStop:'PASS'});
   win.destroy();win=null;
  }
 }catch(e){report.error=e.stack;process.exitCode=1;}
 finally{win?.destroy();fs.writeFileSync(path.resolve(__dirname,'../../exports/odk-ui-stability-check.json'),JSON.stringify(report,null,2));app.exit(process.exitCode||0);}
});
