const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
test('browser navigation never reloads or replaces the catalogue; only the list button loads its selected tab',async()=>{
 const handlers=new Map(),calls=[],windowEvents=new Map();let bridge,selected='https://programs.sbs.co.kr/culture/A/main';
 class BrowserWindow{constructor(){this.webContents={send(){},isDestroyed:()=>false};}setMenu(){}isDestroyed(){return false;}on(name,fn){windowEvents.set(name,fn);}loadFile(){}}
 class Bridge{constructor(onPage=()=>{}){this.onPage=onPage;bridge=this;}async start(){}get connected(){return true;}async requestPage(){return {url:selected};}close(){}}
 const app={setName(){},requestSingleInstanceLock:()=>true,on(){},whenReady:()=>Promise.resolve(),getPath:()=>'/fixture',quit(){}};
 const mockFS={...fs,existsSync(){return false;},readFileSync(){throw Error('no settings');},writeFileSync(){},renameSync(){}};
 const realRequire=require;
 const fakeRequire=name=>{
  if(name==='electron')return {app,BrowserWindow,ipcMain:{handle:(key,fn)=>handlers.set(key,fn)}};
  if(name==='node:fs')return mockFS;
  if(name==='./bridge.cjs')return {OperaBridge:Bridge};
  if(name==='./core.cjs')return {discover:async url=>{calls.push(url);const id=url.includes('/A/')?'A':'B';return {id,title:id};},listAll:async p=>[{id:p.id+'1',title:p.id+' 제목'}]};
  return name.startsWith('./')?realRequire(path.resolve(__dirname,name)):realRequire(name);
 };
 const context=vm.createContext({require:fakeRequire,__dirname,process,console,AbortController,setTimeout,clearTimeout,setInterval,clearInterval,URL,Map});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'main.cjs'),'utf8'),context);
 await new Promise(resolve=>setImmediate(resolve));
 try{
  for(let i=0;i<100;i++)bridge.onPage(i%2?'https://programs.sbs.co.kr/culture/A/main':'https://programs.sbs.co.kr/culture/B/main');
  assert.equal(calls.length,0);
  await handlers.get('sbs:list')(null);let state=await handlers.get('sbs:state')(null);assert.equal(state.program.id,'A');assert.equal(state.url,selected);assert.equal(calls.length,1);
  selected='https://programs.sbs.co.kr/culture/B/main';for(let i=0;i<100;i++)bridge.onPage(selected);
  state=await handlers.get('sbs:state')(null);assert.equal(state.program.id,'A');assert.match(state.url,/\/A\//);assert.equal(calls.length,1);
  await handlers.get('sbs:list')(null);state=await handlers.get('sbs:state')(null);assert.equal(state.program.id,'B');assert.equal(state.episodes[0].id,'B1');assert.equal(calls.length,2);
 }finally{windowEvents.get('closed')?.();}
});
