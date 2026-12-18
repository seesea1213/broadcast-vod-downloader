const {text,subtitleOf,calendarDate}=require('./title-text.cjs');
const {lookup,keyOf,getPage}=require('./broadcasters.cjs');
function parseMBN(html,provider=providers.natural){
 const rows=[];
 for(const li of String(html).matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)){
  const title=text(li[1].match(/class=["']tlt["'][^>]*>([\s\S]*?)<\/span>/i)?.[1]);
  const name=text(li[1].match(/class=["']pg_review_name["'][^>]*>([\s\S]*?)<\/span>/i)?.[1]);
  const number=name.match(/(\d+)\s*회/)?.[1],date=li[1].match(/pg_review_air_date[\s\S]*?(\d{4})\.\s*(\d{2})\.\s*(\d{2})/);
  const href=li[1].match(/href=["']([^"']+)/)?.[1];
  if(number && date)rows.push({number:Number(number),title,date:`${date[1]}-${date[2]}-${date[3]}`,source:href?new URL(href,'https://m.mbn.co.kr').href:'https://m.mbn.co.kr/tv_sub/'+provider.seq+'/'+provider.menu});
 }
 return rows;
}
function parseSBS(data){return(data.list || []).map(e=>({number:Number(e.content?.contentnumber||0),title:text(e.content?.contenttitle || ''),date:calendarDate(e.broaddate),source:e.mediaid?`https://programs.sbs.co.kr/sns/sharemedia/${e.mediaid}`:''}));}
const providers={
 natural:{key:'mbn-natural',kind:'mbn',label:'MBN',seq:'592',menu:'3166'},
 tail:{key:'sbs-tail',kind:'sbs',label:'SBS',programId:'S01_P457619085'},
 gral:{key:'sbs-gral',kind:'sbs',label:'SBS',programId:'S01_V0000010101'},
 storyY:{key:'sbs-story-y',kind:'sbs',label:'SBS',programId:'S01_V0000339666'}
};
function providerFor(program){
 const t=keyOf(program.title);
 if(program.slug==='living-in-nature'||t==='나는자연인이다')return providers.natural;
 if(program.slug==='a-story-about-the-day-3'||t==='꼬리에꼬리를무는그날이야기')return providers.tail;
 if(t==='그것이알고싶다')return providers.gral;
 if(t==='궁금한이야기y')return providers.storyY;
 if(t==='추적60분')return {key:'kbs-T2023-0193',kind:'kbs',label:'KBS',programId:'T2023-0193'};
 return lookup(program);
}
function mergeRecords(a=[],b=[]){
 const map=new Map();
 for(const x of [...a,...b])map.set([x.number,x.date,x.part||'',x.source||''].join('|'),x);
 return [...map.values()];
}
function applyTitles(program,rows,records=[],label='공식'){
 let official=0,fallback=0,odk=0;const byNumber=new Map(),byDate=new Map();
 for(const r of records){
  const title=subtitleOf(r.title,r.number,program.title),date=calendarDate(r.date),number=Number(r.number);
  if(!date||!Number.isSafeInteger(number)||number<0)continue;
  const item={...r,number,title,date};
  for(const [index,key] of [[byNumber,number],[byDate,date]]){if(!index.has(key))index.set(key,[]);index.get(key).push(item);}
 }
 for(const ep of rows){
  ep.odkNumber??=ep.number;ep.odkDate??=ep.date;ep.odkTitle??=ep.title;
  ep.number=ep.odkNumber;ep.date=ep.odkDate;ep.title=ep.odkTitle;
  delete ep.officialDate;delete ep.officialSource;
  const numbered=Number(ep.number)>0;
  const samePart=r=>!ep.part||!r.part||Number(ep.part)===Number(r.part);
  const candidates=(byNumber.get(Number(ep.number))||[]).filter(samePart);
  const onDay=(byDate.get(ep.date)||[]).filter(samePart);
  let matches=numbered?candidates.filter(r=>r.date===ep.date):onDay;
  if(!matches.length&&onDay.length===1&&!onDay[0].number)matches=onDay;
  if(!matches.length&&numbered)matches=candidates.filter(r=>!ep.date||Math.abs(Date.parse(r.date)-Date.parse(ep.date))<=7*86400000);
  const unique=new Map(matches.map(r=>[[r.number,r.date,r.title,r.part||''].join('|'),r]));
  if(unique.size===1){
   const r=unique.values().next().value;
   ep.date=ep.officialDate=r.date;ep.officialSource=r.source;
   if(!numbered&&r.number)ep.number=r.number;
   if(r.title){
    const suffix=r.part&&!r.title.endsWith('('+r.part+'부)')?' ('+r.part+'부)':'';
    ep.title=(Number(ep.number)>0?Number(ep.number)+'회 ':'')+r.title+suffix;ep.titleSource=label+' 공식';official++;continue;
   }
  }
  if(ep.hasEpisodeTitle){ep.titleSource='ODK';if(!numbered&&ep.number)ep.title=ep.number+'회 '+ep.odkTitle;odk++;}
  else{ep.title=(ep.number!==''?ep.number+'회 ':'')+program.title;ep.titleSource='프로그램명';fallback++;}
 }
 return {official,fallback,odk};
}
async function enrichTitles(program,rows,cache,fetchOfficial,onProgress=()=>{},signal){
 const provider=providerFor(program);if(!provider)return applyTitles(program,rows);
 const entry=cache[provider.key] ||= {records:[],updatedAt:0};
 let summary=applyTitles(program,rows,entry.records,provider.label);
 const needed=rows.filter(e=>!e.officialDate);
 if(!needed.length)return summary;
 const fresh=Date.now()-Number(entry.updatedAt||0)<6*3600000;
 const retryLater=entry.lastAttempt>Number(entry.updatedAt||0)&&Date.now()-entry.lastAttempt<5*60000;
 if(retryLater||fresh&&needed.every(e=>entry.checked?.includes(e.id)))return summary;
 const numbers=needed.map(e=>Number(e.number)).filter(n=>n>0);
 const min=Math.min(...numbers),dates=needed.map(e=>e.odkDate).filter(Boolean).sort();
 if(!Number.isFinite(min)&&!dates.length)return summary;
 let page=1,offset=0,loaded=false;const seen=new Set(),priorAttempt=entry.lastAttempt;entry.lastAttempt=Date.now();
 try{
  while(true){
   signal?.throwIfAborted();let records,more=true;
   if(provider.kind==='mbn'){
    const body=new URLSearchParams({c:'review',seq:provider.seq,menu_seq_no:provider.menu,menu_cls_cd:'10',pnum:String(page),page:String(page),bcastDay:'',order:'Y'}).toString();
    const html=await fetchOfficial('https://m.mbn.co.kr/tv/program_ajax_v2.1.mbn',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body,signal});records=parseMBN(html,provider);
    const total=Number(html.match(/totalCnt\s*=\s*['"](\d+)/)?.[1] || 0);more=!total || page*20<total;page++;
   }else if(provider.kind==='mbc'||provider.kind==='kbs'){
    const result=await getPage(provider,page++,offset,fetchOfficial,signal);
    records=result.records;more=result.more;offset+=records.length;
   }else{
    const url=`https://static.apis.sbs.co.kr/play-api/1.0/sbs_vodalls?programid=${provider.programId}&absolute_show=Y&mdadiv=01&sort=new&offset=${offset}&limit=100&platform=pc`;
    const data=JSON.parse(await fetchOfficial(url,{signal}));records=parseSBS(data);offset+=(data.list || []).length;more=!!data.list?.length;
   }
   if(!records.length)break;
   const key=records.map(r=>r.number+'|'+r.date).join(',');if(seen.has(key))break;seen.add(key);
   loaded=true;entry.records=mergeRecords(entry.records,records);onProgress(`${provider.label} 공식 회차 제목 확인 · ${entry.records.length}건`);
   const oldest=records.map(r=>r.date).filter(Boolean).sort()[0];
   const reachedNumber=numbers.length===needed.length&&records.some(r=>r.number>0&&r.number<=min)&&(!dates.length||oldest<=dates[0]);
   if(!more||reachedNumber||(dates.length===needed.length&&oldest&&Date.parse(oldest)<Date.parse(dates[0])-7*86400000))break;
  }
  if(loaded){entry.updatedAt=Date.now();entry.checked=needed.map(e=>e.id);}
 }catch(e){if(signal?.aborted){if(priorAttempt===undefined)delete entry.lastAttempt;else entry.lastAttempt=priorAttempt;throw e;}summary.error=e.message;}
 return {...summary,...applyTitles(program,rows,entry.records,provider.label)};
}
module.exports={parseMBN,parseSBS,providerFor,mergeRecords,applyTitles,enrichTitles};
