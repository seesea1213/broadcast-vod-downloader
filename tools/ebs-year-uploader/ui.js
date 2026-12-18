'use strict';
const $=id=>document.getElementById(id);
const el=(tag,txt,cls)=>{const n=document.createElement(tag);n.textContent=txt;if(cls)n.className=cls;return n;};
const size=n=>n>=1073741824?(n/1073741824).toFixed(2)+' GB':(n/1048576).toFixed(1)+' MB';
let groups=[],drafts={},item,menus=[],meta,busy=false,loading=false,revision=0,dirty=false,refreshing=false;
const notice=(text,error=false)=>{$('notice').textContent=text;$('notice').className=error?'warn':'';};
async function call(method,data){
  const result=await window.ebs[method](data);
  if(result.error)throw Error(result.error);
  return result.value;
}
const backupLabel=r=>({done:'백업·원본 삭제 완료',waiting:'File7 백업 대기·진행 중',held:'백업 보류 · 자동 재시도',
  retry:'백업 접수 필요',unknown:'백업 상태 확인 중'}[r.backup]||'등록 완료');
const attached=g=>g.registration.attachments||g.files;
function controls(){
  const record=item?.registration||{};
  const posted=record.state==='done',locked=posted||record.state==='publishing';
  for(const id of ['refresh','program','loadBoards'])$(id).disabled=busy;
  for(const id of ['title','body','reset','restoreBody','board','save','fix','reload','cover'])$(id).disabled=busy||!item||locked;
  $('reload').disabled||=loading;$('cover').disabled||=loading;$('fix').disabled||=loading;
  $('restoreBody').disabled||=!meta?.body;
  $('preview').disabled=!meta||busy;
  $('publish').disabled=busy||locked||loading||!item?.files.length||!!item?.pending||!!item?.missing||!meta||
    !$('title').value.trim()||!$('body').value.trim()||!$('board').value;
  $('check').textContent=record.backup==='retry'?'백업 재시도':'결과 조회';
  $('check').hidden=record.state!=='publishing'&&record.backup!=='retry';$('check').disabled=busy;
  $('publish').hidden=record.state==='publishing';
  $('publish').textContent=posted?'등록 완료':record.state==='prepared'?'재시도 확인':'등록 확인';
  $('state').className=posted?'done':'';
  $('state').textContent=posted?backupLabel(record)+' #'+record.postId:record.state==='publishing'?'결과 확인 필요':dirty?'수정 중':drafts[item?.key]?'저장된 초안':'새 초안';
  for(const btn of $('groups').children)btn.disabled=busy;
}
function drawYears(){
  $('groups').replaceChildren();
  for(const g of groups.filter(x=>x.programId===$('program').value)){
    const btn=el('button','','year'+(item?.key===g.key?' active':''));
    const text=el('div','');
    text.append(el('b',g.year+'년'),el('span',g.registration.state==='done'?backupLabel(g.registration):g.pending?'진행·보류 '+g.pending+'편':g.missing?'누락 '+g.missing+'편':'완료 파일 '+size(g.bytes)));
    btn.append(text,el('b',attached(g).length+'편'));
    btn.onclick=()=>switchTo(g);$('groups').append(btn);
  }
}
function counts(){
  const files=attached(item);
  $('total').textContent=(item.registration.attachments?'게시 영상 ':'영상 ')+files.length+'편 · '+size(files.reduce((n,f)=>n+f.size,0));
  $('remaining').textContent='진행·보류 '+item.pending+'편   /   누락 '+item.missing+'편   /   건너뜀 '+item.skipped+'편';
}
async function save(){
  if(!item||busy)return;
  const draft={key:item.key,title:$('title').value,body:$('body').value,board:$('board').value||drafts[item.key]?.board||''};
  await call('save',draft);
  drafts[draft.key]=draft;
  if(item?.key===draft.key){dirty=false;controls();}
}
function setBoards(){
  const list=$('board'),preferred=drafts[item?.key]?.board;
  list.replaceChildren(new Option(menus.length?'게시판을 직접 선택하세요':'게시판을 불러와 선택하세요',''));
  for(const b of menus)list.add(new Option(b.label,b.key));
  if(menus.some(b=>b.key===preferred))list.value=preferred;
}
async function choose(g){
  item=g;meta=null;dirty=false;
  $('empty').hidden=!!item;$('editor').hidden=!item;
  if(!g){controls();return;}
  const draft=drafts[g.key];
  $('program').value=g.programId;
  $('title').value=draft?.title??g.defaultTitle;
  $('body').value=draft?.body??'';
  $('editor').scrollTop=0;drawYears();counts();setBoards();controls();
  await metadata(false);
}
async function switchTo(g){
  if(busy||item?.key===g?.key)return;
  try{if(dirty)await save();await choose(g);}catch(e){notice(e.message,true);}
}
async function metadata(refresh,home='',local=false){
  const seq=++revision,g=item;
  const previous=meta;
  loading=true;meta=null;$('image').hidden=true;$('imgLabel').hidden=false;$('imgLabel').textContent='공식 이미지 확인 중';
  $('source').textContent='';notice('EBS 프로그램 대표 이미지와 방송 소개를 확인하고 있습니다.');controls();
  try{
    if(!attached(g).length)throw Error('이 연도의 첫 회차 저장이 끝나면 불러올 수 있습니다.');
    const result=local?(await call('cover',g.key)||previous):await call('meta',{key:g.key,refresh,home});
    if(seq!==revision||item?.key!==g.key)return;
    if(!result)throw Error('대표 이미지를 선택하세요.');
    meta=result;$('image').src=result.src;$('image').hidden=false;$('imgLabel').hidden=true;
    $('source').textContent=result.home+' · '+result.width+'×'+result.height;
    if(!$('body').value.trim())$('body').value=result.body;
    notice(!result.body&&!$('body').value.trim()?'방송 소개를 직접 입력하세요.':item.registration.state==='done'?backupLabel(item.registration):item.pending?'이 연도의 다운로드가 끝나면 등록할 수 있습니다.':'방송 정보와 첨부를 확인한 후 게시판을 선택하세요.');
  }catch(e){
    if(seq===revision){
      if(previous){meta=previous;$('image').src=meta.src;$('image').hidden=false;$('imgLabel').hidden=true;}
      else $('imgLabel').textContent='이미지 확인 필요';
      notice(e.message,true);
    }
  }finally{if(seq===revision){loading=false;controls();}}
}
async function refresh(manual=false){
  if(refreshing||busy)return;
  refreshing=true;
  try{
    if(manual&&dirty)await save();
    const r=await call('groups');
    if(busy)return;
    groups=r.groups;drafts={...r.drafts,...drafts};
    const programs=new Map(groups.map(g=>[g.programId,g.program]));
    $('groupCount').textContent=programs.size+'개 방송';
    $('sync').textContent='완료 '+groups.reduce((n,g)=>n+attached(g).length,0)+'편 · '+new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})+' 확인';
    const next=groups.find(g=>g.key===item?.key);
    $('program').replaceChildren(...[...programs].map(([id,title])=>new Option(title,id)));
    if(!next){await choose(groups.find(g=>g.files.length&&!g.registration.state)||groups[0]);drawYears();return;}
    $('program').value=next.programId;
    const first=!item.files.length&&next.files.length;
    const finished=item.pending&&!next.pending;
    const changedBackup=item.registration.backup!==next.registration.backup;
    item=next;drawYears();counts();controls();
    if(changedBackup||next.registration.backup)notice(backupLabel(next.registration));
    else if(first)await metadata(false);
    else if(finished)notice('이 연도의 작업이 끝났습니다. 최종 첨부 수를 확인하세요.');
    else if(manual)notice('완료 기록을 새로 불러왔습니다.');
  }catch(e){notice(e.message,true);}
  finally{refreshing=false;}
}
function changed(){dirty=true;controls();}
for(const button of document.querySelectorAll('[data-close]'))button.onclick=()=>button.closest('dialog').close();
$('refresh').onclick=()=>refresh(true);
$('program').onchange=()=>switchTo(groups.find(g=>g.programId===$('program').value));
$('title').oninput=$('body').oninput=$('board').onchange=changed;
$('reset').onclick=()=>{$('title').value=item.defaultTitle;changed();};
$('restoreBody').onclick=()=>{$('body').value=meta.body;changed();};
$('save').onclick=async()=>{try{await save();notice('초안을 이 PC에 저장했습니다.');}catch(e){notice(e.message,true);}};
$('cover').onclick=()=>metadata(false,'',true);
$('fix').onclick=()=>{$('homepage').value=meta?.home?.startsWith('https://')?meta.home:'';$('home').showModal();};
$('applyHome').onclick=()=>{$('home').close();metadata(true,$('homepage').value.trim());};
$('reload').onclick=()=>metadata(true);
$('openFiles').onclick=()=>{
  const rows=$('fileRows');rows.replaceChildren();
  $('location').textContent=item.registration.attachments?'게시한 첨부 목록 · '+backupLabel(item.registration):item.files[0]?.path.replace(/[\\/][^\\/]+$/,'')||'완료된 영상 없음';
  for(const f of attached(item)){
    const row=el('div','','row');row.append(el('span',f.name||f.path,'name'),el('small',size(f.size)));rows.append(row);
  }
  $('files').showModal();
};
$('preview').onclick=()=>{
  $('previewImg').src=meta.src;$('previewTitle').textContent=$('title').value;
  $('previewText').textContent=$('body').value;$('previewCount').textContent='별도 첨부 · '+$('total').textContent;
  $('previewBox').showModal();
};
$('loadBoards').onclick=async()=>{
  busy=true;notice('등록 가능한 게시판 조회 중');controls();
  try{menus=await call('boards');setBoards();notice('게시판 '+menus.length+'개를 확인했습니다. 등록할 게시판을 선택하세요.');}
  catch(e){notice(e.message,true);}finally{busy=false;controls();}
};
async function publish(check){
  if(busy||!item)return;
  let message='',warn=false;
  try{
    if(!check)await save();
    busy=true;controls();
    const data=check?item.key:{key:item.key,title:$('title').value,body:$('body').value,
      board:$('board').value,stamp:item.stamp,image:meta.sha};
    const out=await call(check?'reconcile':'publish',data);
    message=out?'게시 완료 #'+out.postId+' · '+backupLabel(out):'등록을 취소했습니다.';
  }catch(e){message=e.message;warn=true;}
  finally{busy=false;await refresh();controls();notice(message,warn);}
}
$('publish').onclick=()=>publish(false);
$('check').onclick=()=>publish(true);
window.ebs.onProgress(text=>notice(text));
window.addEventListener('beforeunload',event=>{if(dirty&&!window.confirm('저장하지 않은 변경을 버리고 종료할까요?'))event.preventDefault();});
refresh();setInterval(()=>{if(!document.querySelector('dialog[open]'))refresh();},25000);
