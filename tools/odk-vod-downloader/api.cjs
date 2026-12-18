const API='https://odkmedia.io/odx/api/v3';
const {text,subtitleOf,calendarDate}=require('./title-text.cjs');
function apiURL(url){const u=new URL(url);if(u.protocol!=='https:' || u.hostname!=='odkmedia.io' || !u.pathname.startsWith('/odx/api/v3/'))throw Error('ODK API 주소가 아닙니다.');return u;}
function apiHeaders(){return {'Service-Name':'odk','Accept-Language':'ko','X-Requested-From':'/player/vod/','Origin':'https://www.ondemandkorea.com','Referer':'https://www.ondemandkorea.com/'};}
function result(data){if(!data || !data.result)throw Error(data?.messages?.__default || data?.title || 'ODK 정보를 받지 못했습니다.');return data.result;}
function programSlug(input){try{const u=new URL(input);if(!/(^|\.)ondemandkorea\.com$/.test(u.hostname))return null;const m=u.pathname.match(/\/(?:player\/vod|program|programs)\/([\w-]+)/);return m?.[1] || null;}catch{return null;}}
async function discover(input,getJSON){const slug=programSlug(input);if(!slug)throw Error('왼쪽에서 방송을 선택해 프로그램 또는 VOD 페이지를 열어주세요.');const p=result(await getJSON(`${API}/program/${slug}/`));return {id:String(p.id),slug,title:text(p.title)||slug,partner:String(p.partner||'').toLowerCase()};}
function episode(raw,program){
 const number=raw.number ?? '',label=number!==''?`${number}회`:'';
 const subtitle=subtitleOf(raw.title,number,program.title);
 const hasEpisodeTitle=!!subtitle;
 const programTitle=text(program.title),title=label?(label+' '+(subtitle || programTitle)):(subtitle || programTitle || raw.slug || '제목 없음');
 const date=calendarDate(raw.release_date || raw.releaseDate);
 return {id:String(raw.id),number,title,hasEpisodeTitle,titleSource:hasEpisodeTitle?'ODK':'프로그램명',date,odkDate:date,odkTitle:title,odkNumber:number,part:raw.part||'',free:['FREE','GUEST'].includes(raw.sales_type || raw.salesType),programTitle,duration:Number(raw.video_duration || raw.videoDuration || 0)/1000};
}
async function listAll(program,getJSON,onPage=()=>{},signal){
 let url=`${API}/program/${encodeURIComponent(program.slug)}/episodes/?kind=series%2Cadditional&page=1&page_size=50`;
 const seen=new Set(),pages=new Set(),rows=[];
 while(url){
  signal?.throwIfAborted();apiURL(url);if(pages.has(url))throw Error('ODK가 같은 목록 페이지를 반복 반환했습니다.');pages.add(url);
  const data=result(await getJSON(url,signal));if(!Array.isArray(data.results))throw Error('ODK 회차 목록 형식이 변경됐습니다.');
  let added=0;for(const raw of data.results){if(raw.id==null || seen.has(String(raw.id)))continue;seen.add(String(raw.id));rows.push(episode(raw,program));added++;}
  onPage([...rows],Number(data.count || rows.length));
  if(!data.results.length)break;if(!added)throw Error('ODK가 중복 회차만 반환했습니다.');
  url=data.next || null;
 }
 return rows;
}
function contentURL(value){
 let u=new URL(value);
 for(let i=0;i<3 && u.searchParams.has('stream_url');i++)u=new URL(u.searchParams.get('stream_url'));
 if(u.protocol!=='https:')throw Error('본편 주소가 HTTPS 형식이 아닙니다.');
 if(u.hostname==='ol.ondemandkorea.com' || [...u.searchParams.keys()].some(k=>k.startsWith('ads.')))throw Error('광고와 분리된 본편 주소를 제공하지 않는 영상입니다.');
 return u.href;
}
function resolveVideo(data){
 const r=result(data);
 if(r.drm && Object.keys(r.drm).length)throw Error('DRM 보호 영상입니다. 일반 본편 다운로드를 지원하지 않습니다.');
 const sources=[...(r.sources || []),...(r.manifests || [])].filter(s=>s.url && /hls|m3u8/i.test(s.type || s.url));
 sources.sort((a,b)=>(parseInt(b.preset || b.quality || '0') || 0)-(parseInt(a.preset || a.quality || '0') || 0));
 const errors=[];
 for(const s of sources){try{return {url:contentURL(s.url),quality:s.preset || s.quality || '자동',duration:Number(r.duration || 0)/1000};}catch(e){errors.push(e.message);}}
 throw Error(errors[0] || '무료 본편 주소가 없습니다. 지역 제한·로그인·이용권 또는 외부 제공 영상 여부를 확인해주세요.');
}
async function freshVideo(id,getJSON){if(!/^\d+$/.test(String(id)))throw Error('회차 ID가 올바르지 않습니다.');return resolveVideo(await getJSON(`${API}/playback/${id}/`));}
module.exports={API,apiURL,apiHeaders,result,programSlug,discover,episode,listAll,contentURL,resolveVideo,freshVideo};
