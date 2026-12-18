'use strict';
const $=id=>document.getElementById(id);
const el=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e;};
let anchor='',state,selected=new Set(),confirmed,page=0,warningUntil=0;
function notice(text){$('message').textContent=text;warningUntil=Date.now()+5500;}
async function invoke(name,...args){
  try{const r=await window.ebs[name](...args);if(r?.error)notice(r.error);return r;}
  catch(e){notice(e.message);}
}
const PAGE=100;
const statuses=new Map();
function visible(){
  const year=$('year').value,query=$('search').value.trim().toLowerCase();
  return state.episodes.filter(e=>(!year||e.year===year)&&(!query||(e.title+' '+(e.number||'')+' '+e.date).toLowerCase().includes(query)));
}
function count(){
  $('older').disabled=$('visit').disabled=!anchor;
  $('link').disabled=!anchor||!state.ready;
  $('series').disabled=!anchor||!state.episodes.find(e=>e.id===anchor)?.seriesId;
  $('selected').textContent=selected.size.toLocaleString()+'편 선택';
  $('start').disabled=!selected.size||state.listing||!state.ready||!state.folder;
  $('start').title=!state.ready?'Opera 확장 0.2.0를 연결하세요':!state.folder?'저장 위치를 지정하세요':'선택한 회차만 받습니다';
}
function paused(id){return ['중단','보류','실패'].includes(statuses.get(id));}
function available(ep){return !ep.reason&&!ep.saved&&(paused(ep.id)||!statuses.has(ep.id));}
function renderList(reset=false){
  const box=$('episodes'),scroll=box.scrollTop,frag=document.createDocumentFragment(),rows=visible();
  if(reset)page=0;
  const pages=Math.max(1,Math.ceil(rows.length/PAGE));
  page=Math.min(page,pages-1);
  $('prev').disabled=page===0;$('next').disabled=page>=pages-1;
  $('page').textContent=(page+1)+' / '+pages+' · '+rows.length.toLocaleString()+'편';
  $('page').parentElement.hidden=pages===1;
  if(!rows.length)frag.append(el('div',state.program?'해당하는 회차가 없습니다.':'위에서 프로그램을 고른 뒤\n최근 회차 또는 전체 회차를 눌러주세요.','empty'));
  for(const ep of rows.slice(page*PAGE,(page+1)*PAGE)){
    const row=el('div',null,'episode'+(anchor===ep.id?' anchor':'')+(ep.saved?' done':'')),cb=el('input'),info=el('div');
    cb.setAttribute('aria-label',ep.title+' 체크');cb.type='checkbox';cb.checked=selected.has(ep.id);cb.disabled=!available(ep);
    cb.onclick=e=>e.stopPropagation();
    cb.onchange=()=>{if(cb.checked)selected.add(ep.id);else selected.delete(ep.id);count();};
    const reason=ep.saved||statuses.get(ep.id)||ep.reason||ep.series||'';
    info.append(el('div',ep.title),el('div',[ep.date,ep.number&&ep.number+"화",reason].filter(Boolean).join('  ·  '),'meta'));
    const basis=el('button',anchor===ep.id?'기준 회차':'기준','basis');
    basis.onclick=e=>{e.stopPropagation();anchor=ep.id;renderList();};
    row.onclick=()=>{if(!cb.disabled)cb.click();};
    row.append(cb,info,basis);frag.append(row);
  }
  box.replaceChildren(frag);box.scrollTop=reset?0:scroll;count();
}
function groupBy(rows,key){
  const groups=new Map();
  for(const row of rows){if(!groups.has(row[key]))groups.set(row[key],[]);groups.get(row[key]).push(row);}
  return groups;
}
const active=j=>['주소 확인','다운로드','재시도'].includes(j.status);
function action(text,method,...args){
  const b=el('button',text);b.onclick=()=>invoke(method,...args);return b;
}
function jobEntry(j,cls){
  const item=el('div',j.title,cls+(j.status==='실패'?' warn':''));
  item.dataset.episode=j.id;
  item.append(el('div',[j.status,j.date,j.detail].filter(Boolean).join(' · '),'detail'));
  return item;
}
function showJobs(){
  const box=$('jobs'),scroll=box.scrollTop;
  const expanded=new Set([...box.querySelectorAll('details[open]')].map(e=>e.dataset.key));
  box.replaceChildren();
  if(!state.jobs.length)box.append(el('div','선택한 회차를 오래된 순으로 시작합니다.\n완료된 파일은 방송 연도별로 정리됩니다.','empty'));
  for(const [id,rows] of groupBy(state.jobs,'programId')){
    const group=el('div',null,'group'),actions=el('div',null,'line'),bar=el('progress');
    const live=rows.filter(active),current=live[0],waiting=rows.some(j=>j.status==='대기'),blocked=rows.find(j=>j.status==='실패');
    const done=rows.filter(j=>j.status==='완료').length;
    const failed=rows.filter(j=>j.status==='실패').length;
    bar.max=rows.length;bar.value=done;
    group.append(el('strong',rows[0].programTitle),el('div','완료 '+done+' / '+rows.length+'편 · 실패 '+failed+'편','meta'),bar);
    for(const job of live)group.append(jobEntry(job,'current'));
    if(blocked)group.append(jobEntry(blocked,'current'));
    if(current||waiting){
      if(current&&!current.stopAfterCurrent)actions.append(action(live.length>1?'진행 중인 2편까지':'이번 편까지','pauseProgram',id));
      if(current?.stopAfterCurrent)actions.append(el('span','완료 후 중단 예정','meta'));
      actions.append(action('중단','stopProgram',id));
    }else{
      if(blocked||rows.some(j=>j.status==='중단'||j.status==='보류'))actions.append(action('전체 연도 재개','resume',id));
      actions.append(action('목록 비우기','clear',id));
    }
    actions.append(action('폴더 열기','openFolder',id));group.append(actions);
    for(const [year,items] of [...groupBy(rows,'year')].sort(([a],[b])=>a.localeCompare(b))){
      const section=el('details');section.dataset.key=id+'-'+year;
      const n=status=>items.filter(j=>j.status===status).length;
      const pending=n('대기'),held=n('보류'),stopped=n('중단')+n('실패'),running=items.filter(active).length;
      const summary=el('summary');
      summary.append(el('strong',year+'년'),' · 완료 '+n('완료')+'/'+items.length);
      const counts=[running&&'진행 '+running,pending&&'대기 '+pending,held&&'보류 '+held,
        n('중단')&&'중단 '+n('중단'),n('실패')&&'실패 '+n('실패')].filter(Boolean);
      if(counts.length)summary.append(el('span',counts.join(' · '),'yearCounts'));
      section.append(summary);
      section.ontoggle=()=>{if(section.open&&section.children.length===1)for(const j of items)section.append(jobEntry(j,'entry'));};
      const line=el('div',null,'yearRow');
      line.dataset.year=year;
      if(/^\d{4}$/.test(year)){
        const buttons=el('div',null,'yearActions');
        const add=(text,title,method,heldOnly=false)=>{
          const button=action(text,method,id,year,heldOnly);
          button.dataset.action=method==='holdYear'?'hold':heldOnly?'resumeHeld':'resume';
          button.title=year+'년 '+title;
          button.setAttribute('aria-label',rows[0].programTitle+' '+button.title);
          if(method==='resume'&&current?.stopAfterCurrent)button.disabled=true;
          buttons.append(button);
        };
        if(pending)add('대기분 보류','대기 '+pending+'편만 보류 · 현재 전송은 계속됩니다','holdYear');
        if(held)add('보류분 재개','연도별로 보류한 '+held+'편만 재개','resume',true);
        if(stopped)add(held||pending?'중단분 재개':'이 연도만 재개','중단된 '+stopped+'편만 재개','resume');
        if(buttons.childElementCount)line.append(buttons);
      }
      section.open=expanded.has(section.dataset.key);line.append(section);group.append(line);
    }
    box.append(group);
  }
  box.scrollTop=scroll;
}
function chooseProgram(){
  const program=state.catalog.find(p=>p.id===$('shows').value);
  $('url').value=program?.url||state.url;
  $('shows').title=program?.title||'연결한 Opera 탭에서 프로그램을 확인합니다.';
}
function render(delta){
  if(!state&&!delta.episodes)return;
  const s={...state,...delta};
  const changed=state?.revision!==s.revision;
  const first=!state;
  state=s;
  if(first){
    for(const p of s.catalog){
      const prefix=p.kind==='jisike'?'':p.kind==='trip'?'기행 · ':'다큐 · ';
      $('shows').add(new Option(prefix+p.title,p.id));
    }
    $('shows').value=s.program?.id||s.catalog[0]?.id||'';
    chooseProgram();
  }
  if(Date.now()>warningUntil)$('message').textContent=s.message+
    (!s.ready&&!s.listing?'  ·  받으려면 Opera 연결을 누르세요.':'');
  $('message').title=$('message').textContent;
  $('connected').textContent=s.ready?'● Opera 연결됨':'○ Opera 연결 대기';
  $('stop').disabled=!s.active;
  if(document.activeElement!==$('concurrent'))$('concurrent').value=s.concurrent;
  $('load').disabled=$('recent').disabled=$('shows').disabled=s.listing;
  $('connected').className=s.ready?'ok':'';
  $('folderPath').textContent=s.folder?s.folder+(s.program?'   ＼   방송 연도':''):'기본 폴더를 선택하세요';
  $('folderPath').title=s.folder;$('programFolder').disabled=!s.program;
  $('program').textContent=s.program?.title||'방송 회차';$('count').textContent=s.episodes.length.toLocaleString()+'건';
  $('load').hidden=s.listing;$('cancelList').hidden=!s.listing;
  const rate=s.savedBps==null?'측정 중':s.savedBps>=1048576?(s.savedBps/1048576).toFixed(2)+' MiB/s':Math.round(s.savedBps/1024)+' KiB/s';
  $('speed').textContent=s.transferring?s.transferring+'편 저장 중 · 합계 '+rate:'회차당 '+s.concurrent+'개 병렬 · 방송당 '+s.parallelEpisodes+'편';
  $('speedPreset').textContent=s.concurrent===16?'기본 8개로':'16개로 가속';
  $('parallel').value=String(s.parallel);
  $('parallelEpisodes').value=String(s.parallelEpisodes);
  if(changed){
    anchor='';selected.clear();$('year').replaceChildren(new Option('전체 연도',''));$('search').value='';
    for(const [year,items] of groupBy(s.episodes,'year'))$('year').add(new Option(year+' · '+items.length+'건',year));
  }
  if(delta.jobs){
    showJobs();statuses.clear();
    for(const job of s.jobs){statuses.set(job.id,job.status);if(!paused(job.id))selected.delete(job.id);}
  }
  for(const j of s.live||[]){
    const detail=[j.status,j.date,j.detail].filter(Boolean).join(' · ');
    for(const node of $('jobs').querySelectorAll('[data-episode="'+CSS.escape(j.id)+'"] .detail')){
      if(node.textContent!==detail)node.textContent=detail;
    }
  }
  if(changed||delta.jobs)renderList(changed);
  count();
}
$('speedPreset').onclick=async()=>{
  const next=state.concurrent===16?8:16;
  const applied=await invoke('options',next,state.parallel,state.parallelEpisodes);
  if(applied===next)notice('다음 전송부터 회차당 '+next+'개 구간을 동시에 받습니다.');
};
$('setup').onclick=()=>$('help').showModal();
$('closeHelp').onclick=()=>$('help').close();
for(const id of ['folder','openFolder','programFolder','cancelList','extensionFolder','extensions','home','doc','jisike','stop'])$(id).onclick=()=>invoke(id);
$('go').onclick=()=>invoke('navigate',$('url').value.trim());
$('shows').onchange=chooseProgram;
$('url').oninput=()=>{$('shows').value='';};
$('load').onclick=()=>invoke('list',$('shows').value,true);
$('recent').onclick=()=>invoke('list',$('shows').value,false);
$('url').onkeydown=e=>{if(e.key==='Enter')$('go').click();};
$('parallelEpisodes').onchange=$('parallel').onchange=$('concurrent').onchange=()=>invoke('options',Number($('concurrent').value),Number($('parallel').value),Number($('parallelEpisodes').value));
$('older').onclick=()=>{
  const rows=visible(),i=rows.findIndex(e=>e.id===anchor);
  if(i<0)return;
  selected=new Set(rows.slice(0,i+1).filter(available).map(e=>e.id));renderList();
};
$('link').onclick=()=>invoke('check',anchor);
$('visit').onclick=()=>invoke('visit',anchor);
$('prev').onclick=()=>{page=Math.max(0,page-1);renderList();$('episodes').scrollTop=0;};
$('next').onclick=()=>{page++;renderList();$('episodes').scrollTop=0;};
$('invert').onclick=()=>{
  selected=new Set(visible().filter(e=>available(e)&&!selected.has(e.id)).map(e=>e.id));renderList();
};
$('series').onclick=()=>{
  const rows=visible(),key=rows.find(e=>e.id===anchor)?.seriesId;
  if(!key)return;
  for(const ep of rows)if(ep.seriesId===key&&available(ep))selected.add(ep.id);
  renderList();
};
$('year').onchange=$('search').oninput=()=>{anchor='';selected.clear();renderList(true);};
$('all').onclick=()=>{selected=new Set(visible().filter(available).map(e=>e.id));renderList();};
$('none').onclick=()=>{selected.clear();renderList();};
$('start').onclick=()=>{
  const rows=visible().filter(e=>selected.has(e.id)&&available(e));
  if(!rows.length)return;
  confirmed={revision:state.revision,id:state.program.id,ids:rows.map(e=>e.id),folder:state.folder};
  $('summary').textContent=state.program.title+' · '+rows.length+'편 · '+rows[0].date+' ~ '+rows.at(-1).date+' · 첫 작업은 '+rows[0].title;
  const resumed=rows.filter(e=>paused(e.id)).length;
  $('target').textContent=[resumed&&('보류 '+resumed+'편은 원래 지정한 저장 위치에서 이어받습니다.'),
    rows.length>resumed&&('새 회차는 '+state.folder+' 아래에 연도별로 저장합니다.')].filter(Boolean).join(' ');
  $('confirm').showModal();
};
$('back').onclick=()=>$('confirm').close();
$('accept').onclick=()=>{
  $('confirm').close();
  if(state.folder!==confirmed.folder)return notice('저장 위치가 바뀌었습니다. 선택을 확인하세요.');
  invoke('start',confirmed.ids,confirmed.id,confirmed.revision);
};
window.ebs.onState(render);
window.ebs.state().then(render);
