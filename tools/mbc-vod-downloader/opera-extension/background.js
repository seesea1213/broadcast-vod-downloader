if(typeof importScripts==='function')importScripts('official.js');
function allowedAPI(value){try{const u=new URL(value);return u.protocol==='https:'&&((u.hostname==='playvod.imbc.com'&&/^\/(?:api\/ContentList_Templete|templete\/(?:VodList|VodView)|NowFree\/(?:FreePlay|)|Vod\/VodPlay)\/?$/i.test(u.pathname))||(u.hostname==='mediaapi.imbc.com'&&/^\/Player\/(?:Free)?(?:PlayerUtil|PlayURLUtil)$/.test(u.pathname))||(u.hostname==='program.imbc.com'&&u.pathname!=='/')||(u.hostname==='m.imbc.com'&&/^\/(?:program|vod)\//i.test(u.pathname)));}catch{return false;}}
const isPage=value=>{try{const u=new URL(value);return u.protocol==='https:'&&['playvod.imbc.com','program.imbc.com','www.imbc.com','m.imbc.com'].includes(u.hostname);}catch{return false;}};
const helpers=new Map(),helperLoads=new Map(),ownedHelpers=new Map(),documentHelpers=new Set(),documentReads=new Map(),inflight=new Set();
let busy=false,documentQueue=Promise.resolve(),restorePromise,saveQueue=Promise.resolve(),lastHelperUse=Date.now(),cleanupTimer,cleaning;
function allowedMediaURL(value){try{const u=new URL(value),h=u.hostname.toLowerCase();return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&h.includes('.')&&!/^[\d.]+$/.test(h)&&!h.includes(':')&&!/(^|\.)(localhost|local|internal|test-invalid)$/.test(h);}catch{return false;}}
function tabURL(value){try{const u=new URL(value);return /^https?:$/.test(u.protocol)?u:null;}catch{return null;}}
function tabTargets(tab,origin){return (tabURL(tab?.url)||tabURL(tab?.pendingUrl))?.origin===origin;}
function closableHelper(tab,item){
  if(!tab||tab.active)return false;
  const url=tabURL(tab.url)||tabURL(tab.pendingUrl);
  return url?url.origin===item.origin:!tab.url||tab.url==='about:blank';
}
async function post(config,route,data){const r=await fetch(`http://127.0.0.1:${config.port}${route}`,{method:'POST',headers:{'Content-Type':'application/json','X-MBC-Key':config.key},body:JSON.stringify(data)});if(!r.ok)throw Error('다운로더 연결 HTTP '+r.status);return r.json();}
async function restoreHelpers(){
  if(!restorePromise)restorePromise=(async()=>{
    if(!chrome.storage?.session)return;
    try{const data=await chrome.storage.session.get('mbcHelperTabs');
      for(const item of data.mbcHelperTabs||[]){
        if(!Number.isInteger(item.id)||!['document','transport'].includes(item.kind)||!isPage(item.origin))continue;
        ownedHelpers.set(item.id,item);
        if(item.kind==='document')documentHelpers.add(item.id);else helpers.set(item.origin,item.id);
      }
    }catch{}
  })();
  return restorePromise;
}
function saveHelpers(){
  if(!chrome.storage?.session)return Promise.resolve();
  const entries=[...ownedHelpers.values()];
  saveQueue=saveQueue.catch(()=>{}).then(()=>chrome.storage.session.set({mbcHelperTabs:entries})).catch(()=>{});
  return saveQueue;
}
async function forgetHelper(id,close=false){
  const item=ownedHelpers.get(id);if(!item)return;
  if(close)try{const t=await chrome.tabs.get(id);if(closableHelper(t,item))await chrome.tabs.remove(id);}catch{}
  ownedHelpers.delete(id);documentHelpers.delete(id);
  if(helpers.get(item.origin)===id)helpers.delete(item.origin);
  await saveHelpers();
}
async function ownHelper(tab,kind,origin){
  ownedHelpers.set(tab.id,{id:tab.id,kind,origin});
  if(kind==='document')documentHelpers.add(tab.id);else helpers.set(origin,tab.id);
  await saveHelpers();await chrome.tabs.update(tab.id,{muted:true});
}
function touchHelpers(){
  lastHelperUse=Date.now();clearTimeout(cleanupTimer);
  cleanupTimer=setTimeout(()=>cleanupHelpers().catch(()=>{}),15500);
  cleanupTimer?.unref?.();
}
async function cleanupHelpers(now=Date.now()){
  if(cleaning)return cleaning;
  const work=cleanupOwnedHelpers(now);cleaning=work;
  try{await work;}finally{cleaning=undefined;}
}
async function cleanupOwnedHelpers(now){
  const inUse=()=>inflight.size||documentReads.size||helperLoads.size||now-lastHelperUse<15000;
  if(inUse())return;
  for(const [id,item]of ownedHelpers){
    let tab;try{tab=await chrome.tabs.get(id);}catch{}
    if(inUse())return;
    // A tab selected or navigated elsewhere by the user becomes their tab.
    try{if(closableHelper(tab,item))await chrome.tabs.remove(id);}catch{}
    ownedHelpers.delete(id);documentHelpers.delete(id);if(helpers.get(item.origin)===id)helpers.delete(item.origin);
  }
  await saveHelpers();
}
async function waitForPage(id,origin){
  const until=Date.now()+30000;
  while(Date.now()<until){
    const tab=await chrome.tabs.get(id);
    const current=tabURL(tab.url),pending=tabURL(tab.pendingUrl);
    // Opera may initially return url:"" (or omit it), with only pendingUrl.
    // Pending navigation is never considered a loaded page for script injection.
    if(current?.origin===origin&&tab.status==='complete'&&(!pending||pending.href===current.href))return id;
    if(current&&current.origin!==origin&&tab.status!=='loading'&&pending?.origin!==origin)throw Error('MBC 보조 탭의 주소가 변경됐습니다.');
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  throw Error('MBC 주소 조회용 탭을 열지 못했습니다. 한국 VPN 연결을 확인해주세요.');
}
async function pageTab(origin,sourceTab){
  await restoreHelpers();if(cleaning)await cleaning;touchHelpers();
  if(helperLoads.has(origin))return helperLoads.get(origin);
  const work=(async()=>{
    const valid=tab=>tab&&!documentHelpers.has(tab.id)&&tabTargets(tab,origin);
    try{const t=await chrome.tabs.get(sourceTab?.id);if(valid(t))return await waitForPage(t.id,origin);}catch{}
    const owned=helpers.get(origin);
    if(owned){
      try{const t=await chrome.tabs.get(owned);if(valid(t))return await waitForPage(owned,origin);}catch(e){await forgetHelper(owned,true);throw e;}
      await forgetHelper(owned);
    }
    const matches=await chrome.tabs.query({url:origin+'/*'});
    const existing=matches.filter(valid).sort((a,b)=>(a.status==='loading')-(b.status==='loading'))[0];
    if(existing)return waitForPage(existing.id,origin);
    let tab;
    try{
      tab=await chrome.tabs.create({url:origin+'/',active:false});
      await ownHelper(tab,'transport',origin);
      return await waitForPage(tab.id,origin);
    }catch(e){if(tab)await forgetHelper(tab.id,true);throw e;}
  })();
  helperLoads.set(origin,work);
  try{return await work;}finally{helperLoads.delete(origin);}
}
function readMBCDocument(url,owned){
  const expected=new URL(url),actual=new URL(location.href);
  if(expected.origin!==actual.origin||expected.pathname.toLowerCase()!==actual.pathname.toLowerCase()||document.readyState==='loading')return {error:'방송 페이지 로딩 중'};
  const html=document.documentElement.outerHTML;
  const bid=[...expected.searchParams].find(([k])=>k.toLowerCase()==='bid')?.[1];
  if(bid){
    const name=/vodview/i.test(expected.pathname)?'broadcastId':'programId';
    const found=html.match(new RegExp('\\bvar\\s+'+name+'\\s*=\\s*["\'](\\d+)["\']'))?.[1];
    if(found!==bid)return {error:'다른 회차 또는 방송 페이지 로딩 중'};
  }
  if(!/\bvar\s+(?:programId|bid)\s*=|m\.imbc\.com\/program\/\d+/i.test(html))return {error:'방송 페이지에 프로그램 정보가 없습니다.'};
  // Only mute/pause the helper created by this extension, never the user's tab.
  if(owned)for(const v of document.querySelectorAll('video')){v.muted=true;v.pause();}
  return {data:html};
}
async function readDocumentInHelper(url){
  const expected=new URL(url);let tab;
  try{
    // Serialize navigation in a single document tab. Media requests never use it.
    for(const id of documentHelpers){
      const item=ownedHelpers.get(id);
      try{const current=await chrome.tabs.get(id);
        if(!current.active&&item?.origin===expected.origin&&tabTargets(current,expected.origin)){tab=current;break;}
      }catch{}
      await forgetHelper(id,true);
    }
    if(tab)await chrome.tabs.update(tab.id,{url,muted:true,active:false});
    else{tab=await chrome.tabs.create({url,active:false});await ownHelper(tab,'document',expected.origin);}
    const until=Date.now()+30000;let reason='방송 페이지 로딩 중';
    while(Date.now()<until){
      try{const r=await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:readMBCDocument,args:[url,true]}),value=r[0]?.result;if(value?.data)return value.data;if(value?.error)reason=value.error;}catch{}
      await new Promise(resolve=>setTimeout(resolve,400));
    }
    throw Error('Opera 방송 페이지 탐색 실패 · '+reason);
  }catch(e){if(tab)await forgetHelper(tab.id,true);throw e;}
}
async function documentHTML(url){
  await restoreHelpers();if(cleaning)await cleaning;touchHelpers();
  if(documentReads.has(url))return documentReads.get(url);
  const work=(async()=>{
    const expected=new URL(url),candidates=await chrome.tabs.query({url:expected.origin+'/*'});
    for(const t of candidates){
      try{
        if(documentHelpers.has(t.id)||tabURL(t.url)?.pathname.toLowerCase()!==expected.pathname.toLowerCase())continue;
        const r=await chrome.scripting.executeScript({target:{tabId:t.id},world:'MAIN',func:readMBCDocument,args:[url,false]});if(r[0]?.result?.data)return r[0].result.data;
      }catch{}
    }
    const read=documentQueue.catch(()=>{}).then(()=>readDocumentInHelper(url));
    documentQueue=read.catch(()=>{});return read;
  })();
  documentReads.set(url,work);try{return await work;}finally{documentReads.delete(url);touchHelpers();}
}
function requestMBCResource(url,format,headers){
  // Use the same XMLHttpRequest path as MBC's player/HLS loader. It remains
  // subject to the browser proxy, CORS and the current account's permissions.
  const media=format==='binary',u=new URL(url),stage=media?'영상 데이터':u.hostname==='mediaapi.imbc.com'?'본편 주소':'회차 목록',prefix=`Opera ${stage} 조회 실패 [${u.hostname}${u.pathname}] · `;
  const run=credentials=>new Promise(resolve=>{
    const xhr=new XMLHttpRequest();let finished=false;
    const done=value=>{if(!finished){finished=true;resolve(value);}};
    xhr.open('GET',url,true);xhr.timeout=45000;xhr.withCredentials=credentials;
    xhr.responseType=media?'arraybuffer':'text';
    if(media){for(const [name,value] of Object.entries(headers||{}))xhr.setRequestHeader(name,value);}
    else xhr.setRequestHeader('Content-Type','application/x-www-form-urlencoded; charset=UTF-8');
    xhr.onprogress=e=>{if(media&&e.loaded>4*1024*1024){done({error:prefix+'영상 서버가 바이트 범위를 지원하지 않거나 응답이 너무 큽니다.'});xhr.abort();}};
    xhr.onerror=()=>done({networkError:true,error:prefix+'브라우저 네트워크 요청 실패(연결·차단·CORS 확인 필요)'});
    xhr.ontimeout=()=>done({error:prefix+'시간 초과'});xhr.onabort=()=>done({error:prefix+'요청 중단'});
    xhr.onload=()=>{
      if(media&&xhr.status===416){done({data:{status:416,base64:'',contentRange:xhr.getResponseHeader('Content-Range')||'',url:xhr.responseURL||url}});return;}
      if(xhr.status<200||xhr.status>=300){done({error:prefix+'HTTP '+xhr.status});return;}
      try{
        if(!media){done({data:JSON.parse(xhr.responseText)});return;}
        const bytes=new Uint8Array(xhr.response);if(bytes.length>4*1024*1024)throw Error('영상 응답이 너무 큽니다.');
        let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
        done({data:{status:xhr.status,base64:btoa(binary),contentType:xhr.getResponseHeader('Content-Type')||'',contentRange:xhr.getResponseHeader('Content-Range')||'',url:xhr.responseURL||url}});
      }catch(e){done({error:prefix+(e instanceof SyntaxError?'JSON 응답이 아닙니다.':e.message)});}
    };
    xhr.send();
  });
  return run(!media).then(result=>result.networkError&&!media&&u.origin!==location.origin?run(false):result);
}
async function executeTask(task,config,sourceTab){
  touchHelpers();
  try{
    const media=task.format==='binary';
    if(!(media?allowedMediaURL(task.url):allowedAPI(task.url)))throw Error('지원하지 않는 요청 주소입니다.');
    if(task.format==='official'){
      const data=await officialTask(task,config);
      await post(config,'/result',{id:task.id,data});return;
    }
    if(media&&(Object.keys(task.headers||{}).some(k=>k!=='Range')||!/^bytes=\d+-\d*$/.test(task.headers?.Range||'')))throw Error('잘못된 영상 범위 요청입니다.');
    if(task.format==='text'){const data=await documentHTML(task.url);await post(config,'/result',{id:task.id,data});return;}
    // All media and playback JSON use the MBC page's browser network path.
    const origin=media||new URL(task.url).hostname==='mediaapi.imbc.com'?'https://playvod.imbc.com':new URL(task.url).origin;
    let tabId;try{tabId=await pageTab(origin,sourceTab);}catch(e){throw Error('Opera 요청용 탭 준비 실패 · '+e.message);}
    const result=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:requestMBCResource,args:[task.url,task.format,task.headers||{}]});
    await post(config,'/result',{id:task.id,...(result?.[0]?.result||{error:'MBC 응답이 없습니다.'})});
  }catch(e){await post(config,'/result',{id:task.id,error:e.message}).catch(()=>{});}
  finally{inflight.delete(task.id);touchHelpers();}
}
async function handle(message,sender){
  await restoreHelpers();
  const helperSender=ownedHelpers.has(sender.tab?.id);
  await cleanupHelpers();
  const page=tabURL(sender.url)||tabURL(sender.tab?.url);if(!page)return {};
  if(message.type==='pair'){
    if(page.hostname!=='127.0.0.1'||!['/mbc-connect','/mbc-official-connect'].includes(page.pathname))throw Error('연결 페이지가 아닙니다.');
    const port=Number(page.port),key=message.key;if(!(port>0&&port<65536)||!/^[a-f0-9]{48}$/.test(key))throw Error('연결 정보가 올바르지 않습니다.');
    await chrome.storage.local.set({mbcBridge:{port,key,page:message.target,tabId:sender.tab.id}});return {ok:true};
  }
  if(message.type!=='tick'||!isPage(page.href)||helperSender)return {};
  if(busy)return {connected:true};busy=true;
  try{
    const {mbcBridge:config}=await chrome.storage.local.get('mbcBridge');if(!config)return {unpaired:true};
    const active=await chrome.tabs.query({active:true,lastFocusedWindow:true});
    if(active[0]?.id===sender.tab.id||!isPage(config.page)){
      const visible=tabURL(message.page);
      const current=visible?.origin===page.origin&&visible.pathname===page.pathname?visible.href:(sender.tab.url||sender.url);
      if(config.page!==current||config.tabId!==sender.tab.id){
        config.page=current;config.tabId=sender.tab.id;await chrome.storage.local.set({mbcBridge:config});
      }
    }
    const reply=await post(config,'/next',{page:config.page,mediaRelay:true,qualitySelection:true,official:!!chrome.downloads?.search,extensionVersion:chrome.runtime.getManifest?.()?.version||'',limit:Math.max(0,8-inflight.size)});
    const tasks=reply.tasks||(reply.task?[reply.task]:[]),work=[];
    for(const task of tasks){if(inflight.has(task.id))continue;inflight.add(task.id);work.push(executeTask(task,config,sender.tab));}
    // Requests run in parallel while heartbeats keep the bridge connected.
    return {connected:true};
  }finally{busy=false;}
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{handle(m,s).then(reply).catch(e=>reply({error:e.message}));return true;});
// Once the user selects a helper, ownership is released permanently. It is no
// longer reused or closed later when the user switches to another tab.
chrome.tabs?.onActivated?.addListener(({tabId})=>{restoreHelpers().then(()=>forgetHelper(tabId)).catch(()=>{});});
