'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {OperaBridge,replayURL}=require('./bridge.cjs');
const {parseVideo,arrange}=require('./api.cjs');
const {rootPath,sortRows,plan}=require('./annual.cjs');
const ext=fs.existsSync(path.join(__dirname,'opera-extension'))?path.join(__dirname,'opera-extension'):path.join(__dirname,'../opera-extension');
const base='https://worldtrip.ebs.co.kr',episode=base+'/worldtrip/replayView?courseId=BP0PAPD0000000013&stepId=01BP0PAPD0000000013&lectId=123';
test('a series stays selectable, both series and standalone episodes use dated files',()=>{
 const p={title:'세계테마기행',step:'01BP0PAPD0000000013'};
 const group=arrange(p,['삼대(三代)가 산다!','풍요로운 가을 밥상','남부의 숨은 보물찾기','가을 수확 여행'].map((t,i)=>({id:String(i),page:episode,date:'2026.11.'+(26-i),title:'가을엔 타이완, 맛있는 발견 '+t})));
 const settings={folder:'root',programFolders:{}};
 for(const ep of sortRows(group)){
  assert.equal(ep.series,'가을엔 타이완, 맛있는 발견 삼대(三代)가 산다!');
  assert.equal(ep.seriesId,group[0].seriesId);
  assert.equal(plan(ep,p,rootPath(p,settings),{}).final,path.join('root','세계테마기행','2026',ep.date+' '+ep.title+'.mp4'));
 }
 const [ep]=sortRows([{id:'1',title:'영광, 공연예술을 만나다',programTitle:'고향민국',date:'2026.07.16'}]);
 const program={id:'trip',title:'고향민국'};
 assert.equal(plan(ep,program,rootPath(program,settings),{}).final,path.join('root','고향민국','2026','2026-07-16 영광, 공연예술을 만나다.mp4'));
});
test('extension pairing, page selection, two parallel requests, preview rejection and tab reuse',async t=>{
 const bridge=new OperaBridge();await bridge.start();t.after(()=>bridge.close());
 const connect=new URL(bridge.connectionURL(base+'/worldtrip/replayMain'));
 const bad=await fetch(connect.origin+'/next',{method:'POST'});assert.equal(bad.status,403);
 assert.throws(()=>replayURL('https://example.org/worldtrip/replayView?lectId=123'));
 assert.throws(()=>replayURL(base+'/worldtrip/logout?lectId=123'));
 let background,content,creates=0,tab,active=true;
 const fire=(listener,msg,url)=>new Promise(resolve=>listener(msg,{url},resolve));
 const tabs={query:async q=>q.active?[{url:episode}]:tab?[tab]:[],create:async({url})=>{creates++;return tab={url,id:7,active:false};},sendMessage:(id,m)=>fire(content,m,base)};
 const environment={URL,URLSearchParams,AbortSignal,fetch,clearTimeout,setTimeout:(f,n)=>active?setTimeout(()=>{if(active)f();},Math.min(n,30)).unref():null};
 t.after(()=>{active=false;});
 vm.runInNewContext(fs.readFileSync(path.join(ext,'background.js'),'utf8'),{...environment,chrome:{tabs,storage:{session:{set:async()=>{}}},runtime:{onMessage:{addListener(fn){background=fn;}}}}});
 const runtime={sendMessage:async()=>({}),onMessage:{addListener(fn){content=fn;}}};
 vm.runInNewContext(fs.readFileSync(path.join(ext,'content.js'),'utf8'),{...environment,chrome:{runtime},setInterval(){},location:new URL(base),fetch:async(url,opts)=>{
  assert.equal(opts.credentials,'include');
  const id=new URL(url).searchParams.get('lectId'),preview=id==='456';
  return new Response('private-page-field; var tastingYn = "'+(preview?'Y':'N')+'"; lectId: "'+id+'" '+ "{code: 'M50', label: '초고화질(1080p)', src: 'https://wstrotu.ebs.co.kr/test.mp4?"+(preview?'end=300':'ok=1')+"'}");
 }});
 const paired=await fire(background,{type:'pair',key:new URLSearchParams(connect.hash.slice(1)).get('key')},connect.href);
 assert(paired.ok);assert(bridge.connected);
 const [url,full,short]=await Promise.all([bridge.request('page'),bridge.request('video',episode),bridge.request('video',episode.replace('123','456'))]);
 assert.equal(url,episode);assert(!full.includes('private-page-field'));
 assert.equal(parseVideo(full,{id:'123'}).height,1080);assert.throws(()=>parseVideo(short,{id:'456'}),/미리보기/);
 await bridge.request('video',episode);assert.equal(creates,1);
 const ctrl=new AbortController(),task=bridge.request('video',episode,ctrl.signal);ctrl.abort();
 await assert.rejects(task,/중단/);assert.equal(bridge.pending.size,0);
});
