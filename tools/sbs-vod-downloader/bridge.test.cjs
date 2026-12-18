const {test}=require('node:test');const assert=require('node:assert/strict');
const {OperaBridge}=require('./bridge.cjs');
test('Opera JSON round trip reaches waiting caller and cancelled work leaves no stale request',async()=>{
 const b=new OperaBridge();await b.start();
 try {
  const post=async(route,body)=>{const r=await fetch(`http://127.0.0.1:${b.port}${route}`,{method:'POST',headers:{'X-SBS-Key':b.key,'Content-Type':'application/json'},body:JSON.stringify(body)});return r.json();};
  await post('/next',{page:'https://programs.sbs.co.kr/culture/unansweredquestions/main'});
  const waiting=b.requestJSON('https://apis.sbs.co.kr/play-api/1.0/sbs_vodall/123');
  const {task}=await post('/next',{page:b.page});assert.ok(task.id);
  await post('/result',{id:task.id,data:{vod:{source:'browser-result'}}});
  assert.deepEqual(await waiting,{vod:{source:'browser-result'}});
  const ctl=new AbortController();const cancelled=b.requestJSON('https://static.apis.sbs.co.kr/program-api/1.0/menu/test',ctl.signal);ctl.abort();
  await assert.rejects(cancelled,/중단/);assert.equal(b.pending.size,0);
 }finally{b.close();}
});
