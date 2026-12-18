'use strict';
const {decodeEntities}=require('./html-text.cjs');
const TRIP='https://worldtrip.ebs.co.kr', DOC='https://docuprime.ebs.co.kr';
const JIS='https://jisike.ebs.co.kr';
const homes=[TRIP+'/worldtrip/replayMain',DOC+'/docuprime/replay/203',JIS+'/jisike/replayListNew'];
const grouped=new Set(['BP0PAPB0000000005','40055297','40046257']);
const clean=s=>decodeEntities(String(s||'').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim();
function ebsURL(input){
 const u=new URL(input);
 if(u.protocol!=='https:'||u.port||u.username||u.password||!/(^|\.)ebs\.co\.kr$/i.test(u.hostname))throw Error('EBS의 HTTPS 주소만 사용할 수 있습니다.');
 return u;
}
function catalog(html,trip){
 const result=new Map();
 const scope=html.replace(/<!--[\s\S]*?-->/g,'');
 for(const [,href,body] of scope.matchAll(/<a\b[^>]*?\shref="(\/(?:worldtrip\/replay\?stepId=|docuprime\/replay\/\d+\/list\?courseId=)[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)){
  if(!body.includes('class="img"'))continue;
  const u=new URL(decodeEntities(href),trip?TRIP:DOC);
  const step=u.searchParams.get('stepId'), course=u.searchParams.get('courseId');
  const title=clean(body.match(/class="txt_wrap_box">\s*<span>([\s\S]*?)<\/span>/)?.[1]||body.match(/alt="([^"]+)"/)?.[1]).replace(/\s*\(무료\)$/,'').replace('(수어/무료)','(수어)');
  if(!title||!(trip?step:course))continue;
  const kind=trip?'trip':grouped.has(course)?'group':'list';
  const id=trip?'trip-'+step:'doc-'+course;
  const url=kind==='group'?DOC+'/docuprime/newReplay?courseId='+course:u.href;
  result.set(id,{id,title,kind,url,step,course});
 }
 return [...result.values()];
}
function resolveProgram(input,items){
 const u=ebsURL(input),step=u.searchParams.get('stepId'),course=u.searchParams.get('courseId');
 const program=items.find(x=>u.origin===JIS?x.kind==='jisike':u.origin===TRIP?x.kind==='trip'&&(x.step===step||course==='BP0PAPD0000000013'&&x.step==='01BP0PAPD0000000013'):u.origin===DOC&&course&&x.course===course);
 if(!program)throw Error('Opera에서 EBS 프로그램을 열거나 목록에서 방송을 골라주세요.');
 return program;
}
function groups(html,program){
 const results=new Map();
 for(const [,attrs,course,step] of html.matchAll(/<li\b([^>]*?)>\s*<a\b[^>]*href="\/docuprime\/newReplayList"[^>]*data-course-id="(\w+)"\s+data-step-id="(\w+)"/gi)){
  if(course!==program.course)continue;
  results.set(step,{step,title:clean(attrs.match(/data-title="([^"]*)"/)?.[1]),url:DOC+'/docuprime/newReplayList?courseId='+course+'&stepId='+step});
 }
 return [...results.values()];
}
function knowledge(html,program){
 const rows=new Map();
 for(const [,href,body] of html.matchAll(/<a\b[^>]*href="(\/jisike\/vodReplayView\?[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)){
  const page=new URL(decodeEntities(href),JIS),id=page.searchParams.get('lectId');
  if(!/^\d+$/.test(id)||page.searchParams.get('courseId')!==program.course)continue;
  const title=clean(body.match(/<p class="tit">([\s\S]*?)<\/p>/)?.[1]);
  const info=clean(body.match(/<p class="view">([\s\S]*?)<\/p>/)?.[1]);
  if(!title)continue;
  const stamp=info.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
  const date=stamp?[stamp[1],stamp[2].padStart(2,'0'),stamp[3].padStart(2,'0')].join('.'):'';
  const number=info.match(/(\d+)\s*화/)?.[1]||'';
  rows.set(id,{id,title,date,number,page:page.href,programTitle:program.title,flat:true});
 }
 return [...rows.values()];
}
function episodes(html,program,group){
 if(program.kind==='jisike')return knowledge(html,program);
 const results=[];
 const matches=[...html.matchAll(/<a\b[^>]*?\shref="(\/(?:worldtrip\/replayView|docuprime\/vodReplayView)\?[^"]+)"/gi)];
 for(const [i,match] of matches.entries()){
  const url=new URL(decodeEntities(match[1].replace(/\s/g,'')),program.url);
  const id=url.searchParams.get('lectId');
  if(!/^\d+$/.test(id)||program.kind!=='trip'&&url.searchParams.get('stepId')!==(group?.step||program.step)||program.course&&url.searchParams.get('courseId')!==program.course)continue;
  const part=html.slice(match.index,Math.min(matches[i+1]?.index??Infinity,match.index+16000));
  const date=part.match(/class="(?:data|date_info)"[^>]*>\s*(\d{4}[.-]\d\d[.-]\d\d)/)?.[1]?.replaceAll('-','.')||'';
  let title=clean(part.match(/<(?:strong|span) class="(?:cnt|tit_info)(?: [^"]*)?"[^>]*>([\s\S]*?)<\/(?:strong|span)>/i)?.[1]);
  if(!title&&!date)continue;
  if(group?.title&&/^(?:제\s*)?\d+\s*부/.test(title))title=group.title+' '+title;
  const prime=program.course==='BP0PAPB0000000005';
  let series=group?.title;
  if(prime&&series){
   const strip=value=>value.replace(/^(?:EBS\s*)?다큐\s*프라임\s*[-–—:]?\s*/i,'').trim();
   const name=strip(series),part=strip(title);
   series='EBS 다큐프라임 '+name;
   title=part.startsWith(name)?'EBS 다큐프라임 '+part:(series+' '+part).trim();
  }
  const documentary=program.kind!=='trip';
  if(documentary&&!prime&&series){
   const name=series.startsWith(program.title)?series.slice(program.title.length).replace(/^\s*[-–—:]?\s*/,''):series;
   series=name?program.title+' - '+name:program.title;
  }
  title||=program.title;
  if(documentary&&!series)series=title;
  results.push({id,title,date,page:url.href,programTitle:program.title,documentary,...(series?{series,seriesId:group?'doc-'+group.step:'single-'+id}:{})});
 }
 return results;
}
// Worldtrip's player displays four rows per page, including unrelated programmes.
// Use the actual broadcast week and title/step, before applying search or selection.
function arrange(program,items){
 const rows=[...items].sort((a,b)=>b.date.localeCompare(a.date)||Number(b.id)-Number(a.id));
 for(const ep of rows)ep.programTitle=program.title;
 if(program.step!=='01BP0PAPD0000000013')return rows;
 const sets=new Map();
 for(const ep of rows){
  const step=new URL(ep.page).searchParams.get('stepId');
  const d=new Date(ep.date.replaceAll('.','-')+'T00:00:00Z');
  const week=Number.isNaN(+d)?ep.id:+d/86400000-(d.getUTCDay()+6)%7;
  const prefix=ep.title.match(/^(.+?)\s*[-–—－]\s*/)?.[1]?.replace(/\s+/g,'');
  const key=step&&step!==program.step?'step-'+step:'week-'+week+'-'+(prefix||'');
  if(!sets.has(key))sets.set(key,ep.title);
  ep.series=sets.get(key);ep.seriesId=key;
 }
 return rows;
}
function parseVideo(html,ep){
 const id=html.match(/\blectId\s*:\s*["'](\d+)["']/)?.[1];
 if(id&&id!==ep.id)throw Error('선택한 회차와 플레이어 회차가 다릅니다.');
 const tasting=html.match(/\btastingYn\s*=\s*["']([YN])["']/i)?.[1]?.toUpperCase();
 const choices=[];
 let limit=0;
 for(const [,label,src] of html.matchAll(/\bcode:\s*['"]M\d+['"]\s*,\s*label:\s*['"]([^'"]+)['"]\s*,\s*src:\s*['"]([^'"]+)['"]/g)){
  let u;try{u=ebsURL(src.replaceAll('\\/','/').replaceAll('&amp;','&'));}catch{continue;}
  if(!/\.mp4$/i.test(u.pathname))continue;
  if(u.searchParams.has('end')){limit=Number(u.searchParams.get('end'))||-1;continue;}
  choices.push({url:u.href,quality:label,height:Number(label.match(/(\d+)p/)?.[1]||0)});
 }
 if(tasting==='Y'||(!choices.length&&limit)){
  const error=Error('EBS가 '+(limit>0?limit+'초 ':'')+'미리보기만 제공합니다. Opera의 로그인·이용권을 확인하세요.');
  error.preview=true;throw error;
 }
 if(tasting!=='N'||!id||!choices.length)throw Error('EBS에서 본편 MP4를 확인하지 못했습니다. 해당 회차를 Opera에서 확인하세요.');
 const d=html.match(/"duration"\s*:\s*"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?"/);
 return {...choices.sort((a,b)=>b.height-a.height)[0],seconds:d?(+d[1]||0)*3600+(+d[2]||0)*60+(+d[3]||0):0};
}
async function request(fetch,url,signal,form){
 const u=ebsURL(url);
 if(![DOC,TRIP,JIS].includes(u.origin))throw Error('잘못된 목록 경로입니다.');
 for(let i=0;;i++){
  signal?.throwIfAborted();
  try{
   const timeout=AbortSignal.timeout(25000);
   const response=await fetch(u.href,{credentials:'include',cache:'no-store',signal:signal?AbortSignal.any([signal,timeout]):timeout,
    ...(form?{method:'POST',body:new URLSearchParams(form).toString(),headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'}}:{})});
   if(!response.ok)throw Error('EBS HTTP '+response.status);
   return await response.text();
  }catch(err){if(i===2||signal?.aborted)throw err;await new Promise(r=>setTimeout(r,500*(i+1)));}
 }
}
async function list(program,fetch,{signal,all=false,onProgress=()=>{},cache=new Map()}={}){
 const get=(url,form)=>request(fetch,url,signal,form);
 const trip=program.kind==='trip', grouped=program.kind==='group';
 const page=n=>trip?get(TRIP+'/worldtrip/vodSearchList',{orderHit:'N',orderSortSeq:'DESC',currentPage:n,stepId:program.step}):get(program.url+(program.url.includes('?')?'&':'?')+'c.page='+n);
 const first=grouped?await get(program.url):await page(1);
 const sets=grouped?groups(first,program):[];
 const total=trip?Number(first.match(/maxPage\s*=\s*Math\.ceil\(parseInt\((\d+)\)/)?.[1]):0;
 const pages=grouped?sets.length:trip?Math.ceil(total/9):Math.max(1,...Array.from(first.matchAll(/href="\?c\.page=(\d+)/g),m=>Number(m[1])));
 if(!pages||pages>3000)throw Error('EBS 회차 수를 읽을 수 없습니다. 방송 페이지를 확인하세요.');
 const end=all?pages:Math.min(pages,trip?4:grouped?6:2);
 const rows=new Map(),missing=[];
 let next=0,done=0;
 async function worker(){
  while(next<end){
   signal.throwIfAborted();
   const n=next++,group=sets[n],key=program.id+'-'+(group?.step||n);
   try{
    let data=grouped&&n>2&&cache.get(key);
    if(!data){
     const html=grouped?await get(group.url):n===0?first:await page(n+1);
     data=episodes(html,program,group);
     if(!data.length)throw Error('빈 목록');
     if(grouped&&n>2)cache.set(key,data);
    }
    for(const ep of data)rows.set(ep.id,ep);
   }catch(e){if(signal.aborted)throw e;missing.push(group?.title||String(n+1));}
   onProgress(++done,end,rows.size);
  }
 }
 await Promise.all(Array.from({length:Math.min(4,end)},worker));
 if(!rows.size)throw Error('EBS에서 회차를 찾지 못했습니다. 다른 프로그램을 선택하거나 다시 시도하세요.');
 return {rows:arrange(program,rows.values()),missing,total,more:end<pages};
}
module.exports={homes,catalog,resolveProgram,groups,episodes,arrange,parseVideo,request,list,ebsURL};
