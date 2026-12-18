'use strict';
(async()=>{
 if(location.hostname==='127.0.0.1'){
  if(location.pathname!=='/ebs-connect')return;
  const q=new URLSearchParams(location.hash.slice(1)),status=document.getElementById('ebs-status');
  const target=new URL(q.get('target'));
  if(!['https://worldtrip.ebs.co.kr','https://docuprime.ebs.co.kr','https://jisike.ebs.co.kr'].includes(target.origin))return;
  const r=await chrome.runtime.sendMessage({type:'pair',key:q.get('key')});
  if(r?.ok)location.replace(target.href);
  else if(status)status.textContent='연결 실패 · EBS 다운로더에서 다시 연결하세요.';
  return;
 }
 async function video(input){
  const u=new URL(input);
  const path=location.hostname==='worldtrip.ebs.co.kr'?'/worldtrip/replayView':location.hostname==='jisike.ebs.co.kr'?'/jisike/vodReplayView':'/docuprime/vodReplayView';
  if(u.origin!==location.origin||u.pathname!==path||u.username||u.password||!/^\d+$/.test(u.searchParams.get('lectId')))throw Error('EBS 회차 경로가 다릅니다.');
  const r=await fetch(u.href,{credentials:'include',cache:'no-store',signal:AbortSignal.timeout(26000)});
  if(!r.ok)throw Error('Opera 회차 페이지 HTTP '+r.status);
  const page=await r.text();
  // Only return the player's MP4 sources and playback flags. No page, cookies or account details.
  const fields=page.match(/\blectId\s*:\s*["']\d+["']|\btastingYn\s*=\s*["'][YN]["']|"duration"\s*:\s*"PT[\dHMS.]+"|\bcode:\s*['"]M\d+['"]\s*,\s*label:\s*['"][^'"]+['"]\s*,\s*src:\s*['"][^'"]+['"]/gi);
  if(!fields?.length)throw Error('Opera에서 재생 정보를 읽지 못했습니다. EBS 로그인과 해당 회차 재생을 확인하세요.');
  return fields.join('\n');
 }
 chrome.runtime.onMessage.addListener((m,s,reply)=>{
  if(m.type==='ready'){reply({ok:true});return;}
  if(m.type!=='video')return;
  video(m.url).then(data=>reply({data})).catch(e=>reply({error:e.message==='Failed to fetch'?'Opera에서 회차 페이지 연결 실패 · EBS 재생 상태를 확인하세요.':e.message}));
  return true;
 });
 const wake=()=>chrome.runtime.sendMessage({type:'wake'}).catch(()=>{});
 wake();setInterval(wake,10000);
})();
