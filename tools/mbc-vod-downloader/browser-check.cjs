// Integration harness: independent hidden Chromium windows; never controls an existing browser.
const {app,BrowserWindow,ipcMain}=require('electron');
const {OperaBridge}=require('./bridge.cjs');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const report={checks:[],complete:false},output=path.resolve(__dirname,'../../exports/mbc-browser-check.json');
app.whenReady().then(async()=>{
 let browser,ui,bridge;
 try{
  bridge=new OperaBridge();await bridge.start();
  browser=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});
  const dom=new Promise(resolve=>browser.webContents.once('dom-ready',resolve));browser.loadURL('https://playvod.imbc.com/templete/VodList?bid=1000836100000100000').catch(()=>{});await Promise.race([dom,new Promise((_,reject)=>setTimeout(()=>reject(Error('MBC page load timeout')),30000))]);
  let listener;const storage={mbcBridge:{port:bridge.port,key:bridge.key,page:'https://playvod.imbc.com/templete/VodList?bid=1000836100000100000',tabId:1}};
  const chrome={storage:{local:{get:async()=>structuredClone(storage),set:async v=>Object.assign(storage,v)}},tabs:{query:async()=>[{id:1}],get:async()=>({id:1,url:'https://playvod.imbc.com/templete/VodList?bid=1000836100000100000',status:'complete'})},runtime:{onMessage:{addListener:f=>listener=f}},scripting:{executeScript:async({func,args})=>[{result:await browser.webContents.executeJavaScript('('+func.toString()+')(...'+JSON.stringify(args)+')')}]}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'opera-extension/background.js'),'utf8'),{chrome,fetch,URL,setTimeout,clearTimeout,Date,Map});
  const tick=()=>new Promise(resolve=>listener({type:'tick'},{url:'https://playvod.imbc.com/templete/VodList?bid=1000836100000100000',tab:{id:1,url:'https://playvod.imbc.com/templete/VodList?bid=1000836100000100000'}},resolve));await tick();
  for(const [format,url] of [['json','https://playvod.imbc.com/api/ContentList_Templete?programId=1000836100000100000&orderBy=d&selectYear=0&curPage=1&pageSize=2'],['text','https://playvod.imbc.com/Templete/VodView?bid=1000836101127100000']]){
   const waiting=(format==='json'?bridge.requestJSON(url):bridge.requestText(url)).then(data=>({data}),error=>({error}));await tick();const {data,error}=await waiting;if(error)throw error;
   if(format==='json'){assert.ok(data.ContList.length);report.checks.push({officialList:'PASS',rows:data.ContList.length});}
   else{const core=require('./core.cjs'),program=core.parseProgram(data);assert.equal(program.id,'1000836100000100000');report.checks.push({officialHTMLThroughExtension:'PASS',program:program.id});}
  }
  const core=require('./core.cjs'),episodes=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/list.json'),'utf8')).ContList.map(core.episode),calls=[];
  const snapshot={url:'https://playvod.imbc.com/templete/VodList?bid=1000836100000100000',settings:{folder:'C:/downloads',programFolders:{},concurrent:8,parallelPrograms:2},program:{id:'1000836100000100000',title:'PD 수첩'},episodes,jobs:[],connected:true};
  ipcMain.handle('mbc:state',()=>snapshot);ipcMain.handle('mbc:start',(_, ...args)=>{calls.push({name:'start',args});return {};});
  ui=new BrowserWindow({show:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  await ui.loadFile(path.join(__dirname,'index.html'));await new Promise(r=>setTimeout(r,200));
  const result=await ui.webContents.executeJavaScript(`(async()=>{document.querySelector('.episode input').click();document.getElementById('invert').click();const checks=[...document.querySelectorAll('.episode input')].map(x=>x.checked);document.getElementById('start').click();await new Promise(r=>setTimeout(r,100));return checks;})()`);
  assert.deepEqual(result,[false,true]);assert.deepEqual(calls[0].args[0],[episodes[1].id]);report.checks.push({uiPreloadAndCheckedSelection:'PASS',invertSelection:'PASS'});

 }catch(e){report.error=e.stack;process.exitCode=1;}
 finally{report.complete=true;fs.writeFileSync(output,JSON.stringify(report,null,2));browser?.destroy();ui?.destroy();bridge?.close();app.exit(process.exitCode||0);}
});
