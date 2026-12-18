const $ = id => document.getElementById(id);
let state, checked = new Set(), selected = '', episodeKey = '', filter = '';
function el(tag, text, className) {const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(className)e.className=className;return e;}
async function invoke(name, ...args) {try{const r=await window.odk[name](...args);if(r?.error)$('message').textContent=r.error;return r;}catch(e){$('message').textContent=e.message;}}
function visible() {const needle=filter.trim().toLocaleLowerCase();return (state?.episodes || []).filter(x=>!needle || x.title.toLocaleLowerCase().includes(needle));}
function count() {$('start').textContent=`체크한 회차 다운로드 (${checked.size}건)`;}
function renderEpisodes() {
  const box=$('episodes'), scroll=box.scrollTop; box.replaceChildren();
  for(const ep of visible()) {
    const row=el('div',undefined,'episode'+(selected===ep.id?' selected':''));row.setAttribute('role','listitem');
    const cb=el('input');cb.type='checkbox';cb.checked=checked.has(ep.id);cb.setAttribute('aria-label',ep.title+' 체크');
    cb.addEventListener('click',e=>e.stopPropagation());cb.addEventListener('change',()=>{cb.checked?checked.add(ep.id):checked.delete(ep.id);count();});
    const body=el('div');body.append(el('div',ep.title,'title'),el('div',`${ep.date||'날짜 미확인'}${ep.date?(ep.officialDate?' 방송일':' ODK 공개일'):''} · ${ep.free?'무료':'로그인·이용권 확인'}${ep.titleSource?' · 제목: '+ep.titleSource:''}`,'meta'));row.append(cb,body);
    row.addEventListener('click',()=>{selected=ep.id;renderEpisodes();});box.append(row);
  }
  box.scrollTop=scroll;count();
}
const jobRows=new Map();
function renderJobs(list){
 const box=$('jobs'),seen=new Set();
 list.forEach((job,index)=>{
  const key=job.id+'|'+(job.folder||'')+'|'+index;seen.add(key);
  const structure=JSON.stringify([job.title,job.programTitle,job.date,job.status,!!job.stopAfterCurrent,!!job.cancelRequested]);
  let view=jobRows.get(key);
  if(!view||view.structure!==structure){
   const item=el('div',undefined,'job'+(job.status==='실패'?' failed':job.status==='완료'?' done':''));
   const head=el('div',undefined,'job-head');
   head.append(el('div',`${job.programTitle ? '['+job.programTitle+'] ' : ''}${job.title}${job.date?' ('+job.date.replaceAll('-','.')+')':''}`));
   if(['대기','주소 확인','다운로드'].includes(job.status)){
    const buttons=el('div',undefined,'job-actions'),group=job.programId||job.programTitle||job.id;
    if(job.status!=='대기'){
     const pause=el('button',job.stopAfterCurrent?'완료 후 중단 예약됨':'이번 회차 완료 후 중단');
     pause.disabled=!!job.stopAfterCurrent||!!job.cancelRequested;pause.onclick=()=>invoke('pauseProgram',group);buttons.append(pause);
    }
    const stop=el('button','이 방송 중단');stop.title=`${job.programTitle||'이 방송'}의 현재 회차와 대기 회차를 중단합니다.`;
    stop.disabled=!!job.cancelRequested;stop.onclick=()=>invoke('stopProgram',group);buttons.append(stop);head.append(buttons);
   }
   const detail=el('div','','detail'),folder=el('div',job.folder||'','meta');item.append(head,detail,folder);
   if(view)view.item.replaceWith(item);view={item,detail,structure};jobRows.set(key,view);
  }
  const detail=`${job.status}${job.quality?' · '+job.quality:''} · ${job.detail||''}`;
  if(view.detail.textContent!==detail)view.detail.textContent=detail;
  if(box.children[index]!==view.item)box.insertBefore(view.item,box.children[index]||null);
 });
 for(const [key,view]of jobRows)if(!seen.has(key)){view.item.remove();jobRows.delete(key);}
}
function render(s) {
  state=s;if(document.activeElement!==$('url'))$('url').value=s.url;
  $('message').textContent=s.message;$('folderPath').textContent=s.settings?.folder || '저장 폴더를 선택해주세요.';
  if(document.activeElement!==$('concurrent'))$('concurrent').value=s.settings?.concurrent || 8;
  if(document.activeElement!==$('parallelPrograms'))$('parallelPrograms').value=s.settings?.parallelPrograms || 2;
  $('programFolder').disabled=!s.program;
  const specific=s.settings?.programFolders?.[s.program?.id];
  $('programFolderPath').textContent=s.program?`${s.program.title}: ${specific || s.settings?.folder || '폴더 미지정'}${specific?'':' (기본 폴더 사용)'}`:'';
  $('runningCount').textContent=`현재 동시 작업 ${s.runningCount || 0}개 방송`;
  $('program').textContent=s.program?.title || '무료 회차 목록';$('count').textContent=`${s.episodes.length}회차`;
  $('connected').textContent='● 내장 브라우저 · ODK 본편 직접 다운로드';
  $('load').disabled=s.listing;$('cancelList').hidden=!s.listing;$('stop').disabled=!s.active;
  const key=(s.program?.id||'')+'|'+s.episodes.map(x=>x.id+':'+x.title+':'+x.titleSource+':'+x.date+':'+(x.officialDate||'')).join(',');
  if(key!==episodeKey){episodeKey=key;const ids=new Set(s.episodes.map(e=>e.id));checked=new Set([...checked].filter(id=>ids.has(id)));if(!ids.has(selected))selected='';renderEpisodes();}
  renderJobs(s.jobs);
}
$('go').onclick=()=>invoke('navigate',$('url').value);$('url').addEventListener('keydown',e=>{if(e.key==='Enter')$('go').click();});
for(const id of ['back','forward','home','reload','folder','programFolder','ffmpeg','stop','clear','openFolder','cancelList'])$(id).onclick=()=>invoke(id);
$('load').onclick=()=>invoke('list');$('search').oninput=()=>{filter=$('search').value;renderEpisodes();};
$('all').onclick=()=>{for(const e of visible())checked.add(e.id);renderEpisodes();};$('none').onclick=()=>{checked.clear();renderEpisodes();};
$('invert').onclick=()=>{for(const ep of visible()){checked.has(ep.id)?checked.delete(ep.id):checked.add(ep.id);}renderEpisodes();};
$('older').onclick=()=>{
  const i=state.episodes.findIndex(e=>e.id===selected);if(i<0){$('message').textContent='먼저 기준으로 삼을 회차 제목을 클릭해주세요.';return;}
  checked=new Set(state.episodes.slice(i).map(e=>e.id));renderEpisodes();$('message').textContent=`${state.episodes[i].number}회부터 이전 회차 ${checked.size}건을 체크했습니다.`;
};
$('start').onclick=()=>invoke('start',state.episodes.filter(x=>checked.has(x.id)).map(x=>x.id),Number($('concurrent').value),Number($('parallelPrograms').value));
$('link').onclick=()=>invoke('refreshLink',selected);
window.odk.onState(render);window.odk.state().then(render);
