// Public programme descriptions and episode lists don't require the playback
// session. Read them independently; playback/API/media stays in Opera.
const {allowedAPI}=require('./bridge.cjs');
function catalogURL(value){try{const u=new URL(value);return allowedAPI(value)&&u.hostname!=='mediaapi.imbc.com';}catch{return false;}}
function createCatalogReader(bridge,{fetchImpl=fetch,timeout=12000}={}){
 async function read(url,format,signal){
  if(!catalogURL(url))throw Error('공개 회차 목록 주소가 아닙니다.');
  if(signal?.aborted)throw Error('목록 불러오기를 중단했습니다.');
  const ctl=new AbortController(),abort=()=>ctl.abort(),timer=setTimeout(abort,timeout);signal?.addEventListener('abort',abort,{once:true});
  let directError;
  try{
   const r=await fetchImpl(url,{credentials:'omit',signal:ctl.signal,redirect:'follow'});
   if(!r.ok)throw Error('공개 목록 서버 HTTP '+r.status);
   if(r.url&&!catalogURL(r.url))throw Error('공개 목록 서버가 다른 주소로 이동했습니다.');
   const body=await r.text();if(body.length>8*1024*1024)throw Error('목록 응답이 너무 큽니다.');
   if(format==='json'){
    const data=JSON.parse(body);if(!Array.isArray(data.ContList))throw Error('공개 목록 응답 형식이 다릅니다.');return data;
   }
   if(!/\bvar\s+(?:programId|bid)\s*=|m\.imbc\.com\/program\/\d+/i.test(body))throw Error('공개 방송 페이지에 프로그램 정보가 없습니다.');
   return body;
  }catch(e){directError=e;}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  if(signal?.aborted)throw Error('목록 불러오기를 중단했습니다.');
  try{return await (format==='json'?bridge.requestJSON(url,signal):bridge.requestText(url,signal));}
  catch(e){const u=new URL(url);throw Error(`회차 목록 조회 실패 [${u.hostname}${u.pathname}] · 직접 조회: ${directError.name==='AbortError'?'시간 초과':directError.message} · Opera 조회: ${e.message}`);}
 }
 return {json:(url,signal)=>read(url,'json',signal),text:(url,signal)=>read(url,'text',signal)};
}
module.exports={createCatalogReader,catalogURL};
