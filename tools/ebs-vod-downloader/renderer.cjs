const $ = id => document.getElementById(id);
let page=0;const PAGE=100;
let state, checked = new Set(), selected = '', episodeKey = '', filter = '';
function el(tag, text, className) {const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(className)e.className=className;return e;}
async function invoke(name, ...args) {try{const r=await window.ebs[name](...args);if(r?.error)$('message').textContent=r.error;return r;}catch(e){$('message').textContent=e.message;}}
function visible() {const needle=filter.trim().toLocaleLowerCase();return (state?.episodes || []).filter(x=>!needle || (x.title+' '+x.date+' '+(x.number||'')).toLocaleLowerCase().includes(needle));}
function count() {$('start').textContent=`체크한 회차 다운로드 (${checked.size}건)`;}
function renderEpisodes() {
  const box=$('episodes'), scroll=box.scrollTop; box.replaceChildren();
  const rows=visible(),pages=Math.max(1,Math.ceil(rows.length/PAGE));page=Math.min(page,pages-1);
  $('paging').hidden=pages===1;$('prev').disabled=page===0;$('next').disabled=page===pages-1;
  $('page').textContent=(page+1)+' / '+pages+' · 검색 결과 '+rows.length+'건';
  for(const ep of rows.slice(page*PAGE,(page+1)*PAGE)) {
    const row=el('div',undefined,'episode'+(selected===ep.id?' selected':''));row.setAttribute('role','listitem');
    const cb=el('input');cb.type='checkbox';cb.checked=checked.has(ep.id);cb.setAttribute('aria-label',ep.title+' 체크');
    cb.addEventListener('click',e=>e.stopPropagation());cb.addEventListener('change',()=>{cb.checked?checked.add(ep.id):checked.delete(ep.id);count();});
    const body=el('div');body.append(el('div',ep.title,'title'),el('div',(ep.number?ep.number+'화 · ':'')+(ep.date||'방송일 미표기'),'meta'));row.append(cb,body);
    row.addEventListener('click',()=>{selected=ep.id;renderEpisodes();});box.append(row);
  }
  const focus=state.episodes.find(x=>x.id===selected);
  $('series').hidden=!focus?.series||focus.seriesId.startsWith('single-');
  $('groupPath').textContent=focus?.flat?'저장 폴더에 바로 저장 · '+focus.fileName:focus?.folderName?'하위 폴더  ·  '+focus.folderName:'';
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
   head.append(el('div',`${job.programTitle ? '['+job.programTitle+'] ' : ''}${job.title}${!job.flat&&!job.documentary&&job.date?' ('+job.date.replaceAll('-','.')+')':''}`));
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
  if(!s.episodes&&!state)return;
  if(!state){
   for(const kind of ['기행','다큐','지식']){
    const group=el('optgroup');group.label=kind;
    for(const p of s.catalog.filter(p=>(p.kind==='trip'?'기행':p.kind==='jisike'?'지식':'다큐')===kind)){const opt=el('option',p.title);opt.value=p.id;group.append(opt);}
    $('shows').append(group);
   }
  }
  if(s.program?.id!==state?.program?.id){page=0;filter='';$('search').value='';checked.clear();selected='';$('episodes').scrollTop=0;}
  s={...state,...s};state=s;if(document.activeElement!==$('url')&&$('url').dataset.last!==s.url){$('url').value=s.url;$('url').dataset.last=s.url;}
  $('message').textContent=s.message;$('folderPath').textContent=s.settings?.folder || '저장 폴더를 선택해주세요.';
  if(document.activeElement!==$('concurrent'))$('concurrent').value=s.settings?.concurrent || 8;
  if(document.activeElement!==$('parallelPrograms'))$('parallelPrograms').value=s.settings?.parallelPrograms || 2;
  $('runningCount').textContent=`현재 동시 작업 ${s.runningCount || 0}개 방송`;
  $('program').textContent=s.program?.title || '회차 목록';$('count').textContent=`${s.episodes.length}회차`;
  $('connected').textContent=s.connected?'● Opera 연결됨 · 회차별 주소 확인 준비':'○ Opera 연결 대기 · 상단에서 Opera 열기·연결을 누르세요.';
  $('connected').classList.toggle('online',s.connected);
  $('load').disabled=$('recent').disabled=$('start').disabled=s.listing;$('cancelList').hidden=!s.listing;$('stop').disabled=!s.active;
  const key=String(s.revision);
  if(key!==episodeKey){episodeKey=key;const ids=new Set(s.episodes.map(e=>e.id));checked=new Set([...checked].filter(id=>ids.has(id)));if(!ids.has(selected))selected='';renderEpisodes();}
  $('jobStats').textContent='전체 '+s.jobTotal+'건 · 완료 '+s.success+'건 · 실패 '+s.failed+'건';
  $('jobPaging').hidden=s.pages<2;$('jobLabel').textContent=(s.jobPage+1)+' / '+s.pages;
  $('jobPrev').disabled=!s.jobPage;$('jobNext').disabled=s.jobPage+1>=s.pages;
  renderJobs(s.jobs);
}
$('jobNext').onclick=()=>{invoke('jobPage',state.jobPage+1);$('jobs').scrollTop=0;};
$('jobPrev').onclick=()=>{invoke('jobPage',state.jobPage-1);$('jobs').scrollTop=0;};
$('go').onclick=()=>invoke('navigate',$('url').value);$('url').addEventListener('keydown',e=>{if(e.key==='Enter')$('go').click();});
for(const id of ['extensions','extensionFolder','home','folder','jisike','doc','stop','clear','openFolder','cancelList'])$(id).onclick=()=>invoke(id);
$('load').onclick=()=>invoke('list',$('shows').value,true);
$('recent').onclick=()=>invoke('list',$('shows').value,false);
$('prev').onclick=()=>{page--; $('episodes').scrollTop=0;renderEpisodes();};
$('next').onclick=()=>{page++; $('episodes').scrollTop=0;renderEpisodes();};
$('search').oninput=()=>{page=0;filter=$('search').value;$('episodes').scrollTop=0;renderEpisodes();};
$('all').onclick=()=>{for(const e of visible())checked.add(e.id);renderEpisodes();};$('none').onclick=()=>{checked.clear();renderEpisodes();};
$('invert').onclick=()=>{for(const ep of visible()){checked.has(ep.id)?checked.delete(ep.id):checked.add(ep.id);}renderEpisodes();};
$('older').onclick=()=>{
  const i=state.episodes.findIndex(e=>e.id===selected);if(i<0){$('message').textContent='먼저 기준으로 삼을 회차 제목을 클릭해주세요.';return;}
  checked=new Set(state.episodes.slice(i).map(e=>e.id));renderEpisodes();$('message').textContent=`${state.episodes[i].title}부터 이전 회차 ${checked.size}건을 체크했습니다.`;
};
$('start').onclick=()=>invoke('start',state.episodes.filter(x=>checked.has(x.id)).map(x=>x.id),Number($('concurrent').value),Number($('parallelPrograms').value),state.revision);
$('link').onclick=()=>invoke('check',selected);
$('series').onclick=()=>{
 const focus=state.episodes.find(x=>x.id===selected);
 if(!focus?.seriesId)return;
 const siblings=state.episodes.filter(x=>x.seriesId===focus.seriesId);
 for(const ep of siblings)checked.add(ep.id);
 renderEpisodes();$('message').textContent=focus.folderName+' · 목록에 있는 '+siblings.length+'편을 체크했습니다.';
};
$('visit').onclick=()=>invoke('visit',selected);
window.ebs.onState(render);window.ebs.state().then(render);
