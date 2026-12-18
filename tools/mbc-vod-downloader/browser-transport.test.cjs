const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'opera-extension/background.js'),'utf8');
function context(extra={}){return vm.createContext({URL,Map,Set,Uint8Array,btoa,setTimeout,clearTimeout,chrome:{runtime:{onMessage:{addListener(){}}}},...extra});}
test('HTML comes from a matching, loaded document; another episode is never reused',()=>{
 const url='https://playvod.imbc.com/Templete/VodView?bid=1000836101128100000',html='<html><script>var programId="1000836100000100000";var broadcastId="1000836101128100000";var itemId="1577416";</script></html>';
 const c=context({location:{href:url.split('?')[0]},document:{readyState:'complete',documentElement:{outerHTML:html},querySelectorAll:()=>[]}});vm.runInContext(code,c);
 assert.equal(c.readMBCDocument(url,false).data,html);assert.match(c.readMBCDocument(url.replace('112810','112710'),false).error,/다른 회차/);
 c.document.readyState='loading';assert.match(c.readMBCDocument(url,false).error,/로딩/);
});
function tabHarness(){
 let now=1000,next=7,currentReads=0,peakReads=0,created=0;
 const tabs=new Map(),session={},closed=[],navigated=[],requests=[];
 const c=context({Date:{now:()=>now},setTimeout:(fn,ms)=>{if(ms<1000){now+=ms;queueMicrotask(fn);}return 1;},clearTimeout:()=>{},fetch:()=>{throw Error('HTML fetch must not be called');},chrome:{runtime:{onMessage:{addListener(){}}},storage:{session:{get:async()=>session,set:async v=>Object.assign(session,structuredClone(v))}},tabs:{
  query:async()=>[...tabs.values()],get:async id=>{if(!tabs.has(id))throw Error('closed');return {...tabs.get(id)};},
  create:async options=>{created++;const tab={id:next++,url:options.url,active:options.active,status:'loading'};tabs.set(tab.id,tab);await Promise.resolve();return {...tab};},
  update:async(id,options)=>{Object.assign(tabs.get(id),options);if(options.url)navigated.push(options.url);return {...tabs.get(id)};},
  remove:async id=>{closed.push(id);tabs.delete(id);}
 },scripting:{executeScript:async options=>{
  currentReads++;peakReads=Math.max(peakReads,currentReads);await Promise.resolve();
  requests.push(options.args[0]);currentReads--;
  return [{result:{data:'official DOM '+options.args[0]}}];
 }}}});
 vm.runInContext(code,c);
 return {c,tabs,session,closed,navigated,requests,get created(){return created;},get peakReads(){return peakReads;},advance(ms){now+=ms;}};
}

test('concurrent episode reads share one muted tab; idle cleanup closes it and never the user tab',async()=>{
 const h=tabHarness(),a='https://playvod.imbc.com/Templete/VodView?bid=1000836101128100000',b=a.replace('112810','112710');
 h.tabs.set(1,{id:1,url:'https://playvod.imbc.com/templete/VodList',status:'complete',active:true});
 const results=await Promise.all([h.c.documentHTML(a),h.c.documentHTML(b),h.c.documentHTML(a)]);
 assert.equal(h.created,1);assert.equal(h.peakReads,1);assert.equal(results[0],results[2]);assert.deepEqual(h.navigated,[b]);
 assert.equal(h.tabs.get(7).muted,true);assert.equal(h.closed.length,0);
 h.advance(16000);await h.c.cleanupHelpers();assert.deepEqual(h.closed,[7]);assert.ok(h.tabs.has(1));assert.deepEqual(h.session.mbcHelperTabs,[]);
});

test('eight media requests wait for the same loading helper and reuse it after worker restart',async()=>{
 const h=tabHarness();let polls=0;
 const get=h.c.chrome.tabs.get;h.c.chrome.tabs.get=async id=>{const t=await get(id);if(++polls>=3){h.tabs.get(id).status='complete';t.status='complete';}return t;};
 const ids=await Promise.all(Array.from({length:8},()=>h.c.pageTab('https://playvod.imbc.com',{id:1})));
 assert.equal(h.created,1);assert.ok(ids.every(id=>id===7));assert.equal(h.tabs.get(7).muted,true);
 const restarted=context({chrome:h.c.chrome});vm.runInContext(code,restarted);
 assert.equal(await restarted.pageTab('https://playvod.imbc.com',{id:1}),7);assert.equal(h.created,1);
 h.advance(16000);await h.c.cleanupHelpers();assert.deepEqual(h.closed,[7]);
});

test('Opera pendingUrl with empty, missing or about:blank current URL waits without opening duplicate tabs',async()=>{
 for(const initial of ['',undefined,'about:blank']){
  const h=tabHarness();let polls=0;
  const create=h.c.chrome.tabs.create;
  h.c.chrome.tabs.create=async options=>{const t=await create(options);Object.assign(h.tabs.get(t.id),{url:initial,pendingUrl:options.url});return {...h.tabs.get(t.id)};};
  const get=h.c.chrome.tabs.get;
  h.c.chrome.tabs.get=async id=>{const t=await get(id);if(++polls>=3){Object.assign(h.tabs.get(id),{url:t.pendingUrl,status:'complete'});return {...h.tabs.get(id)};}return t;};
  const results=await Promise.allSettled(Array.from({length:8},()=>h.c.pageTab('https://playvod.imbc.com',{id:1})));
  assert.ok(results.every(r=>r.status==='fulfilled'&&r.value===7),JSON.stringify(results.map(r=>({status:r.status,error:r.reason?.message}))));
  assert.equal(h.created,1);h.advance(16000);await h.c.cleanupHelpers();assert.deepEqual(h.closed,[7]);
 }
});

test('a loading timeout closes the owned helper without a second parallel tab; selected tabs are preserved',async()=>{
 const h=tabHarness();
 const results=await Promise.allSettled(Array.from({length:8},()=>h.c.pageTab('https://playvod.imbc.com',{id:1})));
 assert.ok(results.every(r=>r.status==='rejected'));assert.equal(h.created,1);assert.deepEqual(h.closed,[7]);
 await h.c.documentHTML('https://playvod.imbc.com/Templete/VodView?bid=1000836101128100000');
 h.tabs.get(8).active=true;h.advance(16000);await h.c.cleanupHelpers();
 assert.ok(h.tabs.has(8));assert.deepEqual(h.closed,[7]);assert.deepEqual(h.session.mbcHelperTabs,[]);
});

test('credentialed cross-origin API network failure can retry the official anonymous API response',async()=>{
 const calls=[];
 class XHR{open(method,url){this.url=url;}setRequestHeader(){}send(){calls.push(this.withCredentials);queueMicrotask(()=>{if(this.withCredentials)this.onerror();else{this.status=200;this.responseText='{"Msg":"OK"}';this.onload();}});}}
 const c=context({XMLHttpRequest:XHR,location:{origin:'https://playvod.imbc.com'}});vm.runInContext(code,c);
 const r=await c.requestMBCResource('https://mediaapi.imbc.com/Player/PlayerUtil','json',{});assert.equal(r.data.Msg,'OK');assert.deepEqual(calls,[true,false]);
});
