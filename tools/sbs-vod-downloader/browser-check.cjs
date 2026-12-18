// Run with Electron, not node. Hidden test window; no existing browser is controlled.
const {app,BrowserWindow}=require('electron');
const {OperaBridge}=require('./bridge.cjs');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const reportPath=path.resolve(__dirname,'../../exports/sbs-browser-check.json');
const report={started:new Date().toISOString(),checks:[],complete:false};
fs.writeFileSync(reportPath,JSON.stringify(report,null,2));
app.whenReady().then(async()=>{
 const bridge=new OperaBridge();let win;
 try {
  await bridge.start();
  win=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});
  await win.loadURL('data:text/html,<meta charset="utf-8"><title>SBS CORS regression check</title>');
  let listener;
  const chrome={storage:{local:{get:async()=>({sbsBridge:{port:bridge.port,key:bridge.key}})}},runtime:{onMessage:{addListener:f=>{listener=f;}}},scripting:{executeScript:async({func,args})=>[{result:await win.webContents.executeJavaScript('('+func.toString()+')('+JSON.stringify(args[0])+')')}]}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'opera-extension/background.js'),'utf8'),{chrome,fetch,URL,setTimeout,clearTimeout});
  const tick=()=>new Promise(resolve=>listener({type:'tick'},{url:'https://programs.sbs.co.kr/culture/unansweredquestions/main',tab:{id:1,url:'https://programs.sbs.co.kr/culture/unansweredquestions/main'}},resolve));
  await tick();
  for(const url of [
   'https://static.apis.sbs.co.kr/program-api/1.0/menu/unansweredquestions?platform=pc',
   'https://static.apis.sbs.co.kr/play-api/1.0/sbs_vodalls?programid=S01_V0000010101&absolute_show=Y&mdadiv=01&sort=new&offset=0&limit=50&platform=pc'
  ]) {
   const waiting=bridge.requestJSON(url);const guarded=waiting.then(data=>({data}),error=>({error}));
   await tick();const {data,error}=await guarded;if(error)throw error;
   if(url.includes('/menu/')){assert.equal(data.program.fullprogramid,'S01_V0000010101');report.checks.push({menu:'PASS',program:data.program.fullprogramid});}
   else {assert.ok(data.list.length>0);report.checks.push({episodes:'PASS',rows:data.list.length});}
  }
 }catch(e){report.error=e.stack;console.error(e.stack);process.exitCode=1;}
 finally {report.complete=true;fs.writeFileSync(reportPath,JSON.stringify(report,null,2));win?.destroy();bridge.close();app.exit(process.exitCode||0);}
});
