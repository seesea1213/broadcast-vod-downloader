const {test}=require('node:test'),assert=require('node:assert/strict');
const {OperaBridge,allowedAPI}=require('./bridge.cjs');
test('MBC bridge isolates SBS/MBC and transports both HTML and JSON; abort removes pending work',async()=>{
 const b=new OperaBridge();await b.start();
 try{
  const post=async(route,body,key=b.key)=>{const r=await fetch(`http://127.0.0.1:${b.port}${route}`,{method:'POST',headers:{'X-MBC-Key':key,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:r.status===200?await r.json():null};};
  assert.match(b.connectionURL('https://playvod.imbc.com/'),/mbc-connect/);assert.equal((await post('/next',{},'wrong')).status,403);
  await post('/next',{page:'https://playvod.imbc.com/'});
  for(const format of ['json','text']){
   const u=format==='json'?'https://playvod.imbc.com/api/ContentList_Templete?programId=1000836100000100000':'https://playvod.imbc.com/Templete/VodView?bid=1000836101127100000';
   const waiting=format==='json'?b.requestJSON(u):b.requestText(u);const {data}=await post('/next',{page:b.page});assert.equal(data.task.format,format);
   await post('/result',{id:data.task.id,data:format==='json'?{ok:true}:'<html>official</html>'});assert.deepEqual(await waiting,format==='json'?{ok:true}:'<html>official</html>');
  }
  assert.equal(allowedAPI('https://apis.sbs.co.kr/play-api/1.0/sbs_vodall/1'),false);assert.equal(allowedAPI('https://vod.mbc.co.kr.evil.test/index.html?program_id=1'),false);
  const ctl=new AbortController(),pending=b.requestJSON('https://playvod.imbc.com/api/ContentList_Templete',ctl.signal);ctl.abort();await assert.rejects(pending,/중단/);assert.equal(b.pending.size,0);
 }finally{b.close();}
});
