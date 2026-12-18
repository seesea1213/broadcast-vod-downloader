const allowedAPI=value=>{try{const u=new URL(value);return u.protocol==='https:' && ['apis.sbs.co.kr','static.apis.sbs.co.kr'].includes(u.hostname) && /^\/(?:play-api|program-api)\//.test(u.pathname);}catch{return false;}};
async function post(config,route,data) {
  const response=await fetch(`http://127.0.0.1:${config.port}${route}`,{method:'POST',headers:{'Content-Type':'application/json','X-SBS-Key':config.key},body:JSON.stringify(data)});
  if(!response.ok)throw Error(`다운로더 연결 HTTP ${response.status}`);
  return response.json();
}
async function handle(message,sender) {
  const page=new URL(sender.url || sender.tab?.url || 'about:blank');
  if(message.type==='pair') {
    if(page.hostname!=='127.0.0.1' || page.pathname!=='/connect')throw Error('연결 페이지가 아닙니다.');
    const port=Number(page.port),key=message.key;
    if(!(port>0 && port<65536) || !/^[a-f0-9]{48}$/.test(key))throw Error('연결 정보가 올바르지 않습니다.');
    await chrome.storage.local.set({sbsBridge:{port,key}});return {ok:true};
  }
  if(message.type!=='tick' || !/(^|\.)sbs\.co\.kr$/.test(page.hostname) || page.protocol!=='https:')return {};
  const {sbsBridge:config}=await chrome.storage.local.get('sbsBridge');if(!config)return {unpaired:true};
  const {task}=await post(config,'/next',{page:sender.tab?.url || sender.url,manualSelection:true});if(!task)return {connected:true};
  if(task.format==='page'){
    try{
      const [active]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
      const u=new URL(active?.url||'about:blank');
      if(u.protocol!=='https:'||!/(^|\.)sbs\.co\.kr$/.test(u.hostname))throw Error('Opera에서 목록을 불러올 SBS 프로그램 탭을 선택해주세요.');
      await post(config,'/result',{id:task.id,data:{url:u.href}});
    }catch(e){await post(config,'/result',{id:task.id,error:e.message});}
    return {connected:true};
  }
  if(!allowedAPI(task.url))return {error:'지원하지 않는 요청 주소입니다.'};
  try {
    // 실제 SBS 탭의 MAIN world에서 fetch하여 Opera 브라우저 VPN 경로를 사용한다.
    const result=await chrome.scripting.executeScript({target:{tabId:sender.tab.id},world:'MAIN',func:async function(url){
      const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),30000);
      // SBS의 공개 API는 Access-Control-Allow-Origin: * 이며 credential 허용 헤더가 없다.
      // 무료 회차 조회에 쿠키가 필요하지 않으므로 포함하지 않는다.
      try{const r=await fetch(url,{credentials:'omit',signal:ctl.signal});if(!r.ok)throw Error('SBS HTTP '+r.status);return {data:await r.json()};}
      catch(e){const endpoint=new URL(url).pathname;
        const stage=endpoint.includes('/menu/')?'프로그램 정보':endpoint.endsWith('/sbs_vodalls')?'회차 목록':'영상 주소';
        return {error:e.name==='AbortError'?`SBS ${stage} 요청 시간 초과`:e.message==='Failed to fetch'?`SBS ${stage} 요청 실패: 네트워크 또는 브라우저 요청 차단. Opera에서 SBS 페이지를 새로고침한 뒤 다시 시도해주세요.`:`SBS ${stage}: ${e.message}`};
      }finally{clearTimeout(timer);}
    },args:[task.url]});
    const answer=result?.[0]?.result || {error:'SBS 탭에서 응답을 받지 못했습니다.'};
    await post(config,'/result',{id:task.id,...answer});
  }catch(e){await post(config,'/result',{id:task.id,error:e.message});}
  return {connected:true};
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{handle(message,sender).then(reply).catch(e=>reply({error:e.message}));return true;});
