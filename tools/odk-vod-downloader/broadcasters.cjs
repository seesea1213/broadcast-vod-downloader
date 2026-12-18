const {text,calendarDate}=require('./title-text.cjs');
const catalog=require('./broadcast-catalog.json');
const keyOf=value=>text(value).normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'');
const index=new Map();
for(const [kind,rows] of Object.entries(catalog)){
 for(const [title,id] of rows){
  const key=keyOf(title);if(!key)continue;
  const list=index.get(key)||new Map();
  list.set(kind+'-'+id,{kind,id,title});index.set(key,list);
 }
}
function lookup(program){
 const key=keyOf(program.title),partner=String(program.partner||'').toLowerCase();
 let candidates=[...(index.get(key)?.values()||[])];
 if(['sbs','mbc','kbs','mbn'].includes(partner))candidates=candidates.filter(x=>x.kind===partner);
 if(candidates.length!==1)return null;
 const [{kind,id}]=candidates;
 const provider={kind,label:kind.toUpperCase(),key:kind+'-'+id,programId:id};
 if(kind==='mbn')[provider.seq,provider.menu]=id.split('/');
 return provider;
}
function broadcastDate(value){
 return calendarDate(String(value||'').replace(/^(\d{4})(\d{2})(\d{2})/,'$1-$2-$3'));
}
function parseMBC(data){
 if(!Array.isArray(data.ContList))throw Error('MBC 회차 목록 형식 오류');
 return data.ContList.map(r=>({number:Number(r.ContentNumber||0),date:broadcastDate(r.BroadDate),
  title:text(r.ContentTitle),source:'https://playvod.imbc.com/Templete/VodView?bid='+r.ContentId}));
}
function parseKBS(data){
 if(!Array.isArray(data.data))throw Error('KBS 회차 목록 형식 오류');
 return data.data.map(r=>({number:Number(r.program_sequence_number||0),date:broadcastDate(r.program_planned_date),
  title:text(r.program_subtitle||r.epg_contents),part:r.part_number||'',
  source:'https://vod.kbs.co.kr/index.html?'+new URLSearchParams({source:'episode',program_code:r.program_code,program_id:r.program_id})}));
}
async function getPage(provider,page,offset,fetchOfficial,signal){
 const id=provider.programId;
 if(provider.kind==='mbc'){
  const data=JSON.parse(await fetchOfficial('https://playvod.imbc.com/api/ContentList_Templete?'+new URLSearchParams({programId:id,orderBy:'d',selectYear:0,curPage:page,pageSize:50}),{signal}));
  const records=parseMBC(data);
  return {records,more:records.length>0&&(!Number(data.TotalCount)||offset+records.length<Number(data.TotalCount))};
 }
 const q=new URLSearchParams({use_pc:'Y',sort_option:'regular_yn|desc',program_code:id,descriptive_video_service_yn:'N',page,page_size:40});
 const data=JSON.parse(await fetchOfficial('https://static.api.kbs.co.kr/mediafactory/v1/contents?'+q,{signal}));
 return {records:parseKBS(data),more:data.data.length>0&&(!Number(data.page_count)||page<Number(data.page_count))};
}
module.exports={lookup,keyOf,parseMBC,parseKBS,getPage};
