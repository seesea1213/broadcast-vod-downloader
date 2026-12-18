const {test}=require('node:test'),assert=require('node:assert/strict');
const {MediaRelay,CHUNK_SIZE}=require('./media-relay.cjs');
const {OperaBridge}=require('./bridge.cjs');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root='https://cdn.example.com/vod/master.m3u8?token=original';
function fakeBrowser(assets,{hiddenRange=false,delay=0}={}){
 const calls=[];
 return {calls,requestMedia:async(url,headers,signal)=>{
  calls.push({url,headers});if(delay)await new Promise((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(Error('사용자 중단'));},timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},delay);signal?.addEventListener('abort',abort,{once:true});});
  const asset=assets.get(url);if(!asset)throw Error('Opera 영상 HTTP 403');
  const data=Buffer.from(asset.body),[,a,b]=headers.Range.match(/bytes=(\d+)-(\d*)/),start=+a,end=Math.min(b?+b:data.length-1,data.length-1);
  if(start>=data.length)return {status:416,base64:'',url};
  return {status:206,base64:data.subarray(start,end+1).toString('base64'),contentType:asset.type||'video/mp2t',contentRange:hiddenRange?'':`bytes ${start}-${end}/${data.length}`,url};
 }};
}
test('HLS master, variant, init and segment URLs all use Opera; no desktop CDN fetch',async()=>{
 const variant='https://cdn.example.com/vod/sub/variant.m3u8?sig=keep',segment='https://cdn.example.com/vod/sub/one.ts?t=unchanged',init='https://cdn.example.com/vod/init.mp4?i=1';
 const browser=fakeBrowser(new Map([
  [root,{type:'application/vnd.apple.mpegurl',body:'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nsub/variant.m3u8?sig=keep\n'}],
  [variant,{type:'application/vnd.apple.mpegurl',body:'#EXTM3U\n#EXT-X-MAP:URI="../init.mp4?i=1"\n#EXTINF:1,\none.ts?t=unchanged\n#EXT-X-ENDLIST\n'}],
  [segment,{body:Buffer.from([1,2,3,4,5])}],[init,{body:'initialization'}]
 ]));
 const relay=new MediaRelay(browser);const url=await relay.start(root);
 try{
  const master=await(await fetch(url)).text();assert.ok(!master.includes('cdn.example.com'));
  const variantURL=master.split('\n').find(l=>l.startsWith('http'));
  const playlist=await(await fetch(variantURL)).text();
  const segmentURL=playlist.split('\n').find(l=>l.startsWith('http')),initURL=playlist.match(/URI="([^"]+)"/)[1];
  assert.deepEqual(Buffer.from(await(await fetch(segmentURL)).arrayBuffer()),Buffer.from([1,2,3,4,5]));
  assert.equal(await(await fetch(initURL)).text(),'initialization');
  assert.deepEqual(browser.calls.map(c=>c.url),[root,variant,segment,init]);
  const denied=await fetch(url.replace(relay.token,'wrong'));assert.equal(denied.status,403);
 }finally{relay.close();}
});
test('large MP4 is copied exactly across browser ranges, including hidden CORS range headers',async()=>{
 const body=Buffer.alloc(CHUNK_SIZE*2+37);for(let i=0;i<body.length;i++)body[i]=i%251;
 for(const hiddenRange of [false,true]){
  const source='https://cdn.example.com/v.mp4',browser=fakeBrowser(new Map([[source,{body,type:'video/mp4'}]]),{hiddenRange}),relay=new MediaRelay(browser),url=await relay.start(source);
  try{
   assert.deepEqual(Buffer.from(await(await fetch(url)).arrayBuffer()),body);
   const partial=await fetch(url,{headers:{Range:`bytes=${CHUNK_SIZE-11}-${CHUNK_SIZE+13}`}});assert.equal(partial.status,206);assert.deepEqual(Buffer.from(await partial.arrayBuffer()),body.subarray(CHUNK_SIZE-11,CHUNK_SIZE+14));
   assert.ok(browser.calls.every(c=>Number(c.headers.Range.split('-')[1])-Number(c.headers.Range.match(/\d+/)[0])<CHUNK_SIZE));
  }finally{relay.close();}
 }
});
test('explicit HTTP errors and encrypted playlists stop before output completion',async()=>{
 const browser=fakeBrowser(new Map([[root,{type:'application/vnd.apple.mpegurl',body:'#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="secret.key"\n#EXTINF:1,\na.ts'}]])),relay=new MediaRelay(browser),url=await relay.start(root);
 try{assert.equal((await fetch(url)).status,502);assert.match(relay.lastError,/암호화/);assert.equal(browser.calls.length,1);}finally{relay.close();}
 const blocked=new MediaRelay(fakeBrowser(new Map())),blockedURL=await blocked.start(root);
 try{assert.equal((await fetch(blockedURL)).status,502);assert.match(blocked.lastError,/403/);}finally{blocked.close();}
});
test('aborting one relay cancels its browser work without cancelling another job',async()=>{
 const source='https://cdn.example.com/a.ts',assets=new Map([[source,{body:'complete'}]]),ctl=new AbortController(),slow=new MediaRelay(fakeBrowser(assets,{delay:5000}),ctl.signal),fast=new MediaRelay(fakeBrowser(assets));
 const a=await slow.start(source),b=await fast.start(source);
 try{
  const waiting=fetch(a).then(async r=>({status:r.status,body:await r.text()}));
  await new Promise(r=>setTimeout(r,30));ctl.abort();assert.equal((await waiting).status,502);
  assert.equal(await(await fetch(b)).text(),'complete');
 }finally{slow.close();fast.close();}
});
test('updated extension transports media bytes from MAIN-world browser XHR and preserves API credentials',async()=>{
 const bridge=new OperaBridge();await bridge.start();
 const source='https://cdn.example.com/segment.ts',bytes=Buffer.from([0,250,125,3]),requests=[],sender={url:'https://program.imbc.com/pdnote',tab:{id:1,url:'https://program.imbc.com/pdnote',status:'complete'}};
 let listener;
 const storage={mbcBridge:{key:bridge.key,port:bridge.port,page:sender.url,tabId:1}};
 const browserFetch=async(url,options)=>{requests.push({url,options});return new Response(url===source?bytes:JSON.stringify({ok:true}),{status:url===source?206:200,headers:{'Content-Type':url===source?'video/mp2t':'application/json','Content-Range':'bytes 0-3/4'}});};
 class BrowserXHR{
  constructor(){this.headers={};}open(method,url){this.url=url;}setRequestHeader(name,value){this.headers[name]=value;}getResponseHeader(name){return this.responseHeaders.get(name);}
  send(){browserFetch(this.url,{credentials:this.withCredentials?'include':'omit',headers:this.headers}).then(async r=>{this.status=r.status;this.responseURL=this.url;this.responseHeaders=r.headers;if(this.responseType==='arraybuffer')this.response=await r.arrayBuffer();else this.responseText=await r.text();this.onload();});}
 }
 const tabs=new Map([[1,sender.tab]]);let created=0,polls=0;
 const chrome={runtime:{getManifest:()=>({version:'0.1.5'}),onMessage:{addListener:f=>listener=f}},storage:{local:{get:async()=>storage,set:async data=>Object.assign(storage,data)}},tabs:{query:async options=>options.active?[sender.tab]:[...tabs.values()].filter(t=>t.url?.startsWith(options.url.slice(0,-1))),get:async id=>{const t=tabs.get(id);if(!t)throw Error('closed');if(id===2&&++polls>=2){t.url=t.pendingUrl;t.status='complete';delete t.pendingUrl;}return {...t};},create:async options=>{created++;const t={id:2,url:'',pendingUrl:options.url,status:'loading',active:false};tabs.set(2,t);return {...t};},update:async(id,options)=>Object.assign(tabs.get(id),options),remove:async id=>tabs.delete(id)},scripting:{executeScript:async({world,target,func,args})=>{assert.equal(target.tabId,2);assert.equal(tabs.get(2).status,'complete');assert.equal(world,'MAIN');const run=vm.runInNewContext('('+func.toString()+')',{XMLHttpRequest:BrowserXHR,location:{origin:'https://playvod.imbc.com'},setTimeout,clearTimeout,Uint8Array,btoa,URL});return [{result:await run(...args)}];}}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'opera-extension/background.js'),'utf8'),{chrome,fetch,URL,setTimeout,clearTimeout,Date,Map,Set});
 const tick=()=>new Promise(resolve=>listener({type:'tick'},sender,resolve));
 try{
  await tick();assert.equal(bridge.mediaRelay,true);assert.equal(bridge.extensionVersion,'0.1.5');
  const media=bridge.requestMedia(source,{Range:'bytes=0-3'}),json=bridge.requestJSON('https://mediaapi.imbc.com/Player/PlayerUtil?broadcastId=1');
  await tick();const [data,info]=await Promise.all([media,json]);
  assert.deepEqual(Buffer.from(data.base64,'base64'),bytes);assert.deepEqual(info,{ok:true});
  assert.equal(requests.find(r=>r.url===source).options.credentials,'omit');assert.equal(requests.find(r=>r.url!==source).options.credentials,'include');
  assert.equal(bridge.pending.size,0);assert.equal(created,1);assert.equal(tabs.get(1).url,'https://program.imbc.com/pdnote');
 }finally{bridge.close();}
});
