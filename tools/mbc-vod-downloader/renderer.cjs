'use strict';
const $=id=>document.getElementById(id);
const el=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e;};
let changingQuality=false;
function qualityText(mode){
  return mode==='high'?'고화질만 · 고화질이 없으면 건너뜁니다.':mode==='ultra'?'초고화질만 · 초고화질이 없으면 건너뜁니다.':'초고화질 우선 · 없으면 고화질로 받습니다. 일반화질은 건너뜁니다.';
}
let state,selected=new Set(),manual=false,confirmed,jobKey='',listKey='',warningUntil=0;
function notice(text){$('message').textContent=text;warningUntil=Date.now()+5500;}
async function invoke(name,...args){
  try{const r=await window.mbc[name](...args);if(r?.error)notice(r.error);return r;}
  catch(e){notice(e.message);}
}
const statuses=new Map();
function visible(){
  const year=$('year').value,query=$('search').value.trim().toLowerCase();
  return state.episodes.filter(e=>(!year||e.year===year)&&(!query||(e.title+' '+e.number+' '+e.date).toLowerCase().includes(query)));
}
function count(){
  $('selected').textContent=selected.size.toLocaleString()+'편 선택';
  $('start').disabled=!selected.size||state.listing||!state.ready||!state.folder;
  $('start').title=!state.ready?'Opera 연결과 MBC 연동 확장을 확인하세요':!state.folder?'저장 위치를 지정하세요':'선택한 회차만 받습니다';
}
function paused(id){return ['중단','보류','확인 필요'].includes(statuses.get(id));}
function available(ep){return paused(ep.id)||(!ep.reason&&!ep.saved&&!statuses.has(ep.id));}
function renderList(reset=false){
  const box=$('episodes'),scroll=box.scrollTop,frag=document.createDocumentFragment(),rows=visible();
  if(!rows.length)frag.append(el('div',state.program?'해당하는 회차가 없습니다.':'Opera에서 프로그램의 다시보기를 연 뒤\n회차 불러오기를 눌러주세요.','empty'));
  for(const ep of rows){
    const row=el('label',null,'episode'),cb=el('input'),info=el('div');
    cb.type='checkbox';cb.checked=selected.has(ep.id);cb.disabled=!available(ep);
    cb.onchange=()=>{if(cb.checked)selected.add(ep.id);else selected.delete(ep.id);count();};
    const reason=statuses.get(ep.id)||ep.reason||(ep.saved?'기존 파일 확인됨':'');
    info.append(el('div',ep.title),el('div',[ep.date,ep.duration,reason].filter(Boolean).join('  ·  '),'meta'));
    row.append(cb,info);frag.append(row);
  }
  box.replaceChildren(frag);box.scrollTop=reset?0:scroll;count();
}
function groupBy(rows,key){
  const groups=new Map();
  for(const row of rows){if(!groups.has(row[key]))groups.set(row[key],[]);groups.get(row[key]).push(row);}
  return groups;
}
const active=j=>['주소 확인','다운로드','파일 검사','정리 중'].includes(j.status);
function action(text,method,...args){
  const b=el('button',text);b.onclick=()=>invoke(method,...args);return b;
}
function jobEntry(j,cls){
  const item=el('div',j.title,cls+(j.status==='확인 필요'?' warn':''));
  item.dataset.episode=j.id;
  item.append(el('div',[j.status,j.date,j.detail].filter(Boolean).join(' · '),'detail'));
  return item;
}
function showJobs(){
  const box=$('jobs'),scroll=box.scrollTop;
  const expanded=new Set([...box.querySelectorAll('details[open]')].map(e=>e.dataset.key));
  box.replaceChildren();
  if(!state.jobs.length)box.append(el('div','선택한 회차를 한 편씩 받습니다.\n완료된 파일은 방송 연도별로 정리됩니다.','empty'));
  for(const [id,rows] of groupBy(state.jobs,'programId')){
    const group=el('div',null,'group'),actions=el('div',null,'line'),bar=el('progress');
    const current=rows.find(active),waiting=rows.some(j=>j.status==='대기'),blocked=rows.find(j=>j.status==='확인 필요');
    const done=rows.filter(j=>j.status==='완료').length;
    const skips=rows.filter(j=>j.status==='건너뜀').length;
    bar.max=rows.length;bar.value=done+skips;
    group.append(el('strong',rows[0].programTitle),el('div','완료 '+done+' / '+rows.length+'편 · 건너뜀 '+skips+'편','meta'),bar);
    if(current)group.append(jobEntry(current,'current'));
    if(blocked)group.append(jobEntry(blocked,'current'));
    if(current||waiting){
      if(current&&!current.stopAfterCurrent)actions.append(action('이번 편까지','pauseProgram',id));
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
      const pending=n('대기'),held=n('보류'),stopped=n('중단')+n('확인 필요'),running=items.filter(active).length;
      const summary=el('summary');
      summary.append(el('strong',year+'년'),' · 완료 '+n('완료')+'/'+items.length);
      const counts=[running&&'진행 '+running,pending&&'대기 '+pending,held&&'보류 '+held,
        stopped&&'중단 '+stopped,n('건너뜀')&&'건너뜀 '+n('건너뜀')].filter(Boolean);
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
function render(s){
  const changed=state?.revision!==s.revision;
  state=s;
  if(!manual&&document.activeElement!==$('url'))$('url').value=s.url;
  if(Date.now()>warningUntil)$('message').textContent=s.message;
  $('message').title=$('message').textContent;
  $('connected').textContent=s.ready?'● Opera 연결됨 · '+s.extensionVersion:s.connected?'MBC 확장 0.2.1 필요':'○ Opera 연결 대기';
  $('connected').className=s.ready?'ok':'';
  $('folderPath').textContent=s.folder?s.folder+(s.program?'   ＼   방송 연도':''):'기본 폴더를 선택하세요';
  $('folderPath').title=s.folder;$('programFolder').disabled=!s.program;
  $('program').textContent=s.program?.title||'방송 회차';$('count').textContent=s.episodes.length.toLocaleString()+'건';
  $('load').hidden=s.listing;$('cancelList').hidden=!s.listing;
  $('parallel').value=String(s.parallel);
  if(!changingQuality)$('qualityMode').value=s.qualityMode;
  const oldExtension=s.connected&&!s.qualitySelection;
  $('qualityHint').className=oldExtension?'warning':'';
  $('qualityHint').textContent=oldExtension?'화질 선택은 MBC 확장 0.2.1이 필요합니다. 연동 안내를 확인하세요.':
    '모든 방송의 다음 새 전송부터 적용'+(s.qualityMode==='auto'?' · 일반화질 제외':' · 선택한 화질이 없으면 건너뜀');
  if(changed){
    selected.clear();$('year').replaceChildren(new Option('전체 연도',''));$('search').value='';
    for(const [year,items] of groupBy(s.episodes,'year'))$('year').add(new Option(year+' · '+items.length+'건',year));
  }
  const key=s.jobs.map(j=>j.id+j.status+(j.stopAfterCurrent?'!':'')).join('|');
  if(key!==jobKey){jobKey=key;showJobs();}
  else for(const j of s.jobs){
    if(!active(j))continue;
    const detail=[j.status,j.date,j.detail].filter(Boolean).join(' · ');
    for(const node of $('jobs').querySelectorAll('[data-episode="'+j.id+'"] .detail')){
      if(node.textContent!==detail)node.textContent=detail;
    }
  }
  const newListKey=s.jobs.map(j=>j.id+j.status).join('|');
  if(changed||newListKey!==listKey){
    listKey=newListKey;statuses.clear();
    for(const job of s.jobs){statuses.set(job.id,job.status);if(!paused(job.id))selected.delete(job.id);}
    renderList(changed);
  }
  count();
}
$('setup').onclick=()=>$('help').showModal();
$('closeHelp').onclick=()=>$('help').close();
for(const id of ['folder','openFolder','programFolder','cancelList','extensionFolder','extensions'])$(id).onclick=()=>invoke(id);
$('go').onclick=()=>invoke('navigate',$('url').value.trim());
$('url').oninput=()=>{manual=true;};
$('current').onclick=()=>{manual=false;$('url').value=state.url;};
$('load').onclick=()=>invoke('list',$('url').value);
$('url').onkeydown=e=>{if(e.key==='Enter'&&!state.listing)$('load').click();};
$('qualityMode').onchange=async()=>{
  const el=$('qualityMode'),mode=el.value;
  changingQuality=true;el.disabled=true;
  try{
    const result=await invoke('qualityMode',mode);
    if(result===mode)state.qualityMode=mode;
    el.value=state.qualityMode;
  }finally{el.disabled=false;changingQuality=false;}
};
$('parallel').onchange=()=>invoke('parallel',Number($('parallel').value));
$('year').onchange=$('search').oninput=()=>{selected.clear();renderList(true);};
$('all').onclick=()=>{selected=new Set(visible().filter(available).map(e=>e.id));renderList();};
$('none').onclick=()=>{selected.clear();renderList();};
$('start').onclick=()=>{
  const rows=state.episodes.filter(e=>selected.has(e.id)&&available(e));
  if(!rows.length)return;
  confirmed={id:state.program.id,ids:rows.map(e=>e.id),folder:state.folder};
  $('qualitySummary').textContent=qualityText(state.qualityMode);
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
  invoke('start',confirmed.ids,confirmed.id);
};
window.mbc.onState(render);
window.mbc.state().then(render);
