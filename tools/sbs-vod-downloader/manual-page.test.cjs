const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {OperaBridge}=require('./bridge.cjs');
test('explicit page selection reads the active Opera tab, never a background sender, and rejects another service',async()=>{
 const bridge=new OperaBridge();await bridge.start();let listener,active='https://programs.sbs.co.kr/culture/active/main';
 const storage={sbsBridge:{port:bridge.port,key:bridge.key}},sender={url:'https://programs.sbs.co.kr/culture/background/main',tab:{id:5,url:'https://programs.sbs.co.kr/culture/background/main'}};
 const chrome={runtime:{onMessage:{addListener:fn=>listener=fn}},storage:{local:{get:async()=>storage}},tabs:{query:async()=>[{id:9,url:active}]}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'opera-extension/background.js'),'utf8'),{chrome,fetch,URL});
 const tick=()=>new Promise(resolve=>listener({type:'tick'},sender,resolve));
 try{
  await tick();const waiting=bridge.requestPage();await tick();assert.equal((await waiting).url,active);
  active='https://example.com/';const rejected=bridge.requestPage();const outcome=assert.rejects(rejected,/SBS 프로그램 탭/);await tick();await outcome;assert.equal(bridge.pending.size,0);
 }finally{bridge.close();}
});
