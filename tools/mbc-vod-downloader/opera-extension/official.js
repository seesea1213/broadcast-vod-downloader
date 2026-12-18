// Operate only the official MBC quality dialog opened for this job.
const officialWait=ms=>new Promise(r=>setTimeout(r,ms));
const activeDialogs=new Map();
const officialOrigin='https://playvod.imbc.com/Vod/VodDownLoadPop?Itemid=';

function qualityControl(expected,submit,mode='auto') {
  if(location.href!==expected||document.readyState==='loading')return 'waiting';
  const visible=e=>e&&!e.disabled&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const button=document.querySelector('button#btnDownload');
  if(!visible(button)||button.classList.contains('off'))return 'waiting';
  if(!['auto','high','ultra'].includes(mode))return 'waiting';
  const ultra=document.querySelector('input#rbtBitRate3[type=radio][name=quality]');
  const high=document.querySelector('input#rbtBitRate2[type=radio][name=quality]');
  const useUltra=mode==='ultra'||(mode==='auto'&&ultra&&!ultra.disabled);
  const choice=useUltra?'rbtBitRate3':'rbtBitRate2';
  const quality=useUltra?'초고화질':'고화질';
  const label=document.querySelector('label[for="'+choice+'"]');
  const radio=useUltra?ultra:high;
  if(!radio||radio.disabled){
    const known=ultra||high||document.querySelector('input#rbtBitRate1[name=quality]');
    return known&&document.readyState==='complete'&&(radio||!label)?'missing':'waiting';
  }
  if(!label||label.textContent.trim()!==quality||
     !/^[1-9]\d*$/.test(radio.value)||!button.textContent.includes('다운로드'))return 'waiting';
  if(!submit)return 'ready';
  if(!radio.checked)radio.click();
  if(!radio.checked||!visible(button)||button.disabled)return 'waiting';
  button.click();
  return quality;
}
function matchesTransfer(file,job) {
  if(!file||!Number.isSafeInteger(file.id)||Date.parse(file.startTime)<job.since||
     !Number.isFinite(Date.parse(file.startTime)))return false;
  const name=file.filename.split(/[\\/]/).pop();
  return new RegExp('(?:^|_)'+job.content+'(?:_|[. (])').test(name)&&/\.mp4$/i.test(name);
}
async function findTransfer(job) {
  const query=Number.isSafeInteger(job.downloadId)?{id:job.downloadId}:
    {startedAfter:new Date(job.since-1).toISOString(),filenameRegex:job.content,limit:10};
  const files=(await chrome.downloads.search(query)).filter(item=>matchesTransfer(item,job));
  if(files.length>1)throw Error('같은 회차의 전송이 여러 건입니다. Opera 다운로드 목록을 확인하세요.');
  return files[0];
}
function transferInfo(file) {
  if(!file)return {state:'absent'};
  return {id:file.id,state:file.state,paused:file.paused,bytes:file.bytesReceived,total:file.totalBytes,
    error:file.error,filename:file.state==='complete'?file.filename:undefined};
}
async function releaseDialog(tabId,url) {
  if(activeDialogs.get(tabId)!==url)return;
  activeDialogs.delete(tabId);
  try{
    const tab=await chrome.tabs.get(tabId);
    if(!tab.active&&tab.url===url&&(!tab.pendingUrl||tab.pendingUrl===url))await chrome.tabs.remove(tabId);
  }catch{}
}
chrome.tabs?.onActivated?.addListener(({tabId})=>activeDialogs.delete(tabId));

async function officialTask(task,config) {
  const job=task.headers;
  if(!job||!/^\d{10,24}$/.test(job.content)||!/^[1-9]\d{0,14}$/.test(job.item)||
    task.url!=='https://playvod.imbc.com/Templete/VodView?bid='+job.content||
    !Number.isSafeInteger(job.since)||job.since<=0)throw Error('회차 식별 정보 오류');
  const old=await findTransfer(job);
  if(job.action==='check')return transferInfo(old);
  if(job.action==='pause'||job.action==='resume'){
    if(!old||old.id!==job.downloadId||old.state!=='in_progress')return transferInfo(old);
    const record=(await chrome.storage.session.get('official-'+old.id))['official-'+old.id];
    if(record!==job.content)throw Error('이 확장에서 시작한 전송만 제어할 수 있습니다.');
    if(job.action==='pause'&&!old.paused)await chrome.downloads.pause(old.id);
    if(job.action==='resume'&&old.paused)await chrome.downloads.resume(old.id);
    return transferInfo(await findTransfer(job));
  }
  if(job.action!=='begin'||Math.abs(Date.now()-job.since)>45000)throw Error('오래된 시작 요청입니다.');
  const mode=job.qualityMode??'auto';
  if(!['auto','high','ultra'].includes(mode))throw Error('화질 설정을 확인하세요.');
  if(old)return transferInfo(old);
  const url=officialOrigin+job.item, tab=await chrome.tabs.create({url,active:false});
  activeDialogs.set(tab.id,url);
  let submitted=false,quality='';
  try{
    const until=Date.now()+20000;
    while(Date.now()<until){
      const current=await chrome.tabs.get(tab.id);
      if(current.active||!activeDialogs.has(tab.id))throw Error('사용자가 선택한 탭은 자동 조작하지 않습니다.');
      if(current.status==='loading'||!current.url||current.url==='about:blank'){await officialWait(350);continue;}
      if(current.url!==url)throw Error('MBC 로그인 또는 이용권 상태를 확인하세요.');
      const control=async submit=>(await chrome.scripting.executeScript({
        target:{tabId:tab.id},func:qualityControl,args:[url,submit,mode]}))[0]?.result;
      const state=await control(false);
      if(state==='missing')return {state:'missing'};
      if(state==='ready'){
        // Stop or disconnect while waiting for the dialog must not initiate a transfer.
        const {ok}=await post(config,'/confirm-job',{id:task.id});
        if(!ok||!activeDialogs.has(tab.id))throw Error('시작 요청이 취소됐습니다.');
        quality=await control(true);
        if(!['초고화질','고화질'].includes(quality))throw Error('공식 화질을 선택할 수 없습니다.');
        submitted=true;break;
      }
      await officialWait(400);
    }
    if(!submitted)throw Error('공식 다운로드 창 대기 시간 초과. 로그인과 이용권을 확인하세요.');
    const deadline=Date.now()+17000;
    while(Date.now()<deadline){
      const item=await findTransfer(job);
      if(item){
        await chrome.storage.session.set({['official-'+item.id]:job.content});
        return {...transferInfo(item),quality};
      }
      await officialWait(500);
    }
    throw Error('전송을 확인하지 못했습니다. Opera의 저장 창·403·권한 안내를 확인하세요.');
  }finally{
    // Leave an unresolved response open so the user can read the site's reason.
    if(!submitted||await findTransfer(job).catch(()=>null))await releaseDialog(tab.id,url);
    else activeDialogs.delete(tab.id);
  }
}
