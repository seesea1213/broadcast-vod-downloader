'use strict';
const sites={'https://jisike.ebs.co.kr':'/jisike/replayListNew','https://worldtrip.ebs.co.kr':'/worldtrip/replayMain','https://docuprime.ebs.co.kr':'/docuprime/replay/203'};
const pendingTabs=new Map();
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function post(config,route,data){
 const r=await fetch('http://127.0.0.1:'+config.port+route,{method:'POST',headers:{'Content-Type':'application/json','X-EBS-Key':config.key},body:JSON.stringify(data),signal:AbortSignal.timeout(5000)});
 if(!r.ok)throw Error('EBS 연결 HTTP '+r.status);
 return r.json();
}
function getTab(origin){
 if(!Object.hasOwn(sites,origin))throw Error('지원하지 않는 사이트입니다.');
 if(!pendingTabs.has(origin))pendingTabs.set(origin,(async()=>{
  const tabs=await chrome.tabs.query({url:origin+'/*'});
  const tab=tabs.find(t=>t.active&&!t.discarded)||tabs.find(t=>!t.discarded)||await chrome.tabs.create({active:false,url:origin+sites[origin]});
  for(let n=0;n<45;n++){
   try{if((await chrome.tabs.sendMessage(tab.id,{type:'ready'}))?.ok)return tab.id;}catch{}
   await wait(250);
  }
  throw Error('Opera에서 해당 EBS 사이트를 새로고침한 뒤 다시 시도하세요.');
 })().finally(()=>pendingTabs.delete(origin)));
 return pendingTabs.get(origin);
}
async function perform(c,task){
 let result;
 try{
  if(task.type==='page'){
   const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
   if(!tab?.url||!Object.hasOwn(sites,new URL(tab.url).origin))throw Error('Opera에서 EBS 프로그램 탭을 선택하세요.');
   result={data:tab.url};
  }else if(task.type==='video'){
   const tab=await getTab(new URL(task.url).origin);
   result=await chrome.tabs.sendMessage(tab,{type:'video',url:task.url});
   if(!result)throw Error('EBS 탭에서 응답이 없습니다.');
  }else throw Error('잘못된 요청입니다.');
 }catch(e){result={error:e.message};}
 await post(c,'/result',{id:task.id,...result});
}
let current=null,timer,busy=false;
async function poll(){
 if(busy||!current)return;
 busy=true;const cfg=current;
 try{
  const {jobs}=await post(cfg,'/next',{});
  for(const task of jobs)perform(cfg,task).catch(()=>{});
 }catch{if(cfg===current)current=null;}
 finally{busy=false;clearTimeout(timer);if(current)timer=setTimeout(poll,750);}
}
async function handle(msg,sender){
 const u=new URL(sender.url);
 if(msg.type==='pair'&&u.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.pathname==='/ebs-connect'&&u.port&&/^[a-f0-9]{48}$/.test(msg.key)){
  const cfg={port:Number(u.port),key:msg.key};
  await chrome.storage.session.set({ebsLink:cfg});current=cfg;await poll();
  return {ok:!!current};
 }
 if(msg.type==='wake'&&Object.hasOwn(sites,u.origin)&&!current){
  current=(await chrome.storage.session.get('ebsLink')).ebsLink;
  if(current)await poll();
 }
 return {};
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{handle(m,s).then(reply).catch(e=>reply({error:e.message}));return true;});
