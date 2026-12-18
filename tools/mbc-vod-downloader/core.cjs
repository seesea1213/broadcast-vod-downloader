const path=require('node:path');
const {decodeEntities}=require('./html-text.cjs');
function cleanName(s){let v=decodeEntities(String(s||'').replace(/<[^>]*>/g,'')).replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').replace(/\s+/g,' ').replace(/[. ]+$/g,'').trim();if(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(v))v='_'+v;return v||'제목 없음';}
function dateString(s){const m=String(s||'').match(/^(\d{4})[-.]?(\d{2})[-.]?(\d{2})/);return m?`${m[1]}-${m[2]}-${m[3]}`:'';}
function episodeFileName(ep){return cleanName(ep.title)+(ep.date?` (${dateString(ep.date).replaceAll('-','.')})`:'');}
function query(u,name){return [...u.searchParams].find(([k])=>k.toLowerCase()===name.toLowerCase())?.[1];}
function programSlug(input){try{const u=new URL(input);if(u.protocol!=='https:'||!/(^|\.)imbc\.com$/i.test(u.hostname))return null;
  const bid=query(u,'programId')||query(u,'progCode')||query(u,'bid')||query(u,'broadcastId');if(bid&&/^\d+$/.test(bid))return bid;
  if(u.hostname==='program.imbc.com'&&u.pathname.split('/').filter(Boolean).length)return u.origin+u.pathname;
  if(u.hostname==='m.imbc.com')return u.pathname.match(/\/(?:program|VodList)\/(\d+)/i)?.[1]||null;
  return null;
}catch{return null;}}
function parseProgram(html){
 const id=html.match(/\bvar\s+programId\s*=\s*["'](\d+)["']/)?.[1]||html.match(/\bvar\s+bid\s*=\s*["']?(\d+)/)?.[1]||html.match(/m\.imbc\.com\/program\/(\d+)/)?.[1];
 const title=html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']*)/i)?.[1]||html.match(/<title>([^<]*)<\/title>/i)?.[1]||'';
 return {id,title:cleanName(title.replace(/\s*[|｜]\s*(?:MBC|iMBC).*$/i,''))};
}
function episode(raw){
 const number=String(raw.ContentNumber||'').trim().replace(/^0+(?=\d)/,'');let title=decodeEntities(String(raw.ContentTitle||'').replace(/<[^>]*>/g,'')).trim()||decodeEntities(raw.ProgramTitle)||'MBC 방송';
 if(number&&/^\d+(?:-\d+)?$/.test(number)&&!new RegExp('^\\[?'+number+'\\s*회(?:\\]|\\s|$)').test(title))title=number+'회 '+title;
 if(number&&!/^\d+(?:-\d+)?$/.test(number)&&!title.includes(number))title=number+' '+title;
 return {id:String(raw.ContentId),title,number,date:dateString(raw.BroadDate),programTitle:decodeEntities(raw.ProgramTitle||''),parentCode:String(raw.ProgramId),itemId:String(raw.VodItemId||''),
   downId:String(raw.DownItemId||'').trim(),duration:String(raw.Duration||''),preview:raw.IsPreview==='Y',
   free:raw.IsFree===1||raw.IsFree==='1'||raw.IsPriceFree==='Y',url:'https://playvod.imbc.com/Templete/VodView?bid='+raw.ContentId};
}
async function discover(input,getJSON,getText){
 const u=new URL(input);if(!programSlug(input))throw Error('MBC 프로그램이나 다시보기 회차를 연 뒤 전체 회차를 눌러주세요.');
 let id=query(u,'programId')||query(u,'progCode'),title='';
 const html=await getText(u.href);const parsed=parseProgram(html);id=parsed.id||id;title=parsed.title;
 if(!id&&/vodlist/i.test(u.pathname))id=query(u,'bid');
 if(!id&&u.hostname==='m.imbc.com')id=u.pathname.match(/\/(?:program|VodList)\/(\d+)/i)?.[1];
 if(!/^\d{10,}$/.test(id||''))throw Error('MBC 프로그램 정보를 찾지 못했습니다. 프로그램의 다시보기 목록을 열어주세요.');
 // Take the official programme title from its own episode list, never from an episode headline.
 const data=await getJSON(`https://playvod.imbc.com/api/ContentList_Templete?programId=${id}&orderBy=d&selectYear=0&curPage=1&pageSize=1`);
 title=data.ContList?.[0]?.ProgramTitle||title;
 return {id,slug:id,title:decodeEntities(title)||'MBC 방송'};
}
async function listAll(program,getJSON,onPage=()=>{},signal){
 const rows=[],seen=new Set();
 for(let page=1;;page++){
  signal?.throwIfAborted();const data=await getJSON(`https://playvod.imbc.com/api/ContentList_Templete?programId=${encodeURIComponent(program.id)}&orderBy=d&selectYear=0&curPage=${page}&pageSize=50`,signal);
  if(!Array.isArray(data.ContList))throw Error('MBC 회차 목록 형식이 변경됐습니다.');
  if(!data.ContList.length){if(rows.length<Number(data.TotalCount))throw Error('전체 회차를 받지 못했습니다. 목록을 다시 조회하세요.');break;}
  if(data.ContList.some(r=>typeof r.ContentId==='number'&&!Number.isSafeInteger(r.ContentId)))throw Error('회차 ID가 정확하지 않습니다.');
  let added=0;for(const r of data.ContList){if(!r.ContentId||seen.has(String(r.ContentId)))continue;seen.add(String(r.ContentId));rows.push(episode(r));added++;}
  if(!added)throw Error('MBC가 같은 회차 목록을 반복 반환했습니다.');onPage([...rows],Number(data.TotalCount)||rows.length);
  if(Number(data.TotalCount)>0&&seen.size>=Number(data.TotalCount))break;
 }
 return rows;
}
function checkMessage(data){
 const msg=String(data?.Msg||'');
 if(msg==='OK')return;
 if(/GEO/i.test(msg))throw Error('지역 제한: Opera에서 한국 VPN을 연결한 뒤 해당 MBC 회차를 재생해주세요.');
 if(/Login|Adult/i.test(msg))throw Error('Opera에서 MBC 로그인 또는 연령 확인이 필요합니다.');
 throw Error('MBC가 재생을 허용하지 않았습니다: '+(msg||'응답 없음'));
}
function resolveVideo(data,quality='제공 화질'){
 checkMessage(data);
 if(/3M|Preview|PreVOD/i.test(String(data.ItemType||''))||data.IsPreview==='Y')throw Error('이 화질은 3분 미리보기만 제공됩니다. 전체 영상은 저장하지 않았습니다.');
 if(data.ItemType!=='VOD')throw Error('MBC 본편으로 확인되지 않는 영상입니다.');
 if(data.DRM||data.DrmInfo)throw Error('DRM 보호 영상은 지원하지 않습니다.');
 if(!/^https?:\/\//.test(data.MediaURL||''))throw Error('MBC 본편 주소가 없습니다. 로그인·이용권 또는 지역 제한을 확인해주세요.');
 return {url:data.MediaURL,quality,duration:Number(data.PlayTime)||0};
}
async function freshVideo(ep,getText,getJSON){
 if(!/^\d+$/.test(ep?.id||''))throw Error('잘못된 MBC 회차입니다.');
 const html=await getText('https://playvod.imbc.com/Templete/VodView?bid='+ep.id);
 const itemId=html.match(/\bvar\s+itemId\s*=\s*["'](-?\d+)["']/)?.[1]||ep.itemId;
 if(!/^-?\d+$/.test(itemId||''))throw Error('MBC 영상 정보를 찾지 못했습니다. Opera에서 해당 회차를 열어주세요.');
 const useFree=/\buseMidrollAd\s*=\s*true\b/.test(html),prefix=useFree?'Free':'';
 const base='https://mediaapi.imbc.com/Player/';
 const params=new URLSearchParams({broadcastId:ep.id,itemid:itemId,t:String(Date.now())});
 const info=await getJSON(base+prefix+'PlayerUtil?'+params);checkMessage(info);
 const rank={HD:3,MD:2,SD:1};
 const media=(Array.isArray(info.MediaItemList)?info.MediaItemList:[]).filter(m=>/^\d+$/.test(String(m.ItemId||''))&&rank[m.IconType]);
 media.sort((a,b)=>rank[b.IconType]-rank[a.IconType]);
 const candidates=[...media.map(m=>({id:String(m.ItemId),quality:{HD:'초고화질',MD:'고화질',SD:'일반화질'}[m.IconType]})),{id:itemId,quality:'기본 화질'}];
 const seen=new Set(),errors=[];
 for(const candidate of candidates){
  if(seen.has(candidate.id))continue;seen.add(candidate.id);params.set('itemid',candidate.id);params.set('t',String(Date.now()));
  try{return resolveVideo(await getJSON(base+prefix+'PlayURLUtil?'+params),candidate.quality);}
  catch(e){if(/^지역 제한:|로그인 또는 연령|DRM/.test(e.message))throw e;errors.push(e.message);}
 }
 throw Error([...new Set(errors)].join(' / ')||'다운로드 가능한 MBC 본편 주소가 없습니다.');
}
function downloadArgs(url,file,ffmpeg,concurrent=8){return ['--ignore-config','--proxy=','--no-playlist','--referer','https://playvod.imbc.com/','--downloader','m3u8:native','-N',String(Math.max(1,Math.floor(Number(concurrent)||8))),
 '--retries','10','--fragment-retries','10','--abort-on-unavailable-fragments','--continue','--newline','--no-colors',
 '--progress-template','download:PROGRESS %(progress._percent_str)s | %(progress._speed_str)s | 남음 %(progress._eta_str)s',
 '--ffmpeg-location',path.dirname(ffmpeg),'--remux-video','mp4','--output',file,url];}
module.exports={cleanName,dateString,episodeFileName,episode,programSlug,parseProgram,discover,listAll,checkMessage,resolveVideo,freshVideo,downloadArgs};
