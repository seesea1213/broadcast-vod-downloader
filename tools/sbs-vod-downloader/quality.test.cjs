const {test}=require('node:test');const assert=require('node:assert/strict');const {freshVideo}=require('./core.cjs');
function full(quality){return {vod:{info:{type:'VODMALL_FULL_AD',duration:'4170'},source:{duration:-1,mediasource:{mediarscuse:{'1080p':'07','720p':'05','480p':'02'}[quality],quality,mediaurl:'https://example.test/full.m3u8'}}}};}
test('1080p login requirement falls back to free 720p; unavailable 720p falls back to 480p',async()=>{
 const requested=[];
 const best=await freshVideo('123',async url=>{const q=new URL(url).searchParams.get('rscuse');requested.push(q);return q==='07'?{vod:{info:{required_login:'Y'},source:{}}}:full('720p');});
 assert.equal(best.quality,'720p');assert.deepEqual(requested,['07','05']);
 const low=await freshVideo('123',async url=>new URL(url).searchParams.get('rscuse')==='02'?full('480p'):{vod:{info:{preview_yn:'Y'},source:{duration:60}}});
 assert.equal(low.quality,'480p');
});
test('free full 1080p wins; a lost Opera connection is reported without trying three qualities',async()=>{
 let calls=0;const highest=await freshVideo('123',async()=>{calls++;return full('1080p');});assert.equal(highest.quality,'1080p');assert.equal(calls,1);
 calls=0;await assert.rejects(freshVideo('123',async()=>{calls++;throw Error('Opera 연결이 없습니다.');}),/Opera/);assert.equal(calls,1);
});
test('only explicit SBS service withdrawal yields a skippable error',async()=>{
 const {EpisodeUnavailable}=require('./core.cjs');
 let requests=0;
 const data=info=>({vod:{info:{service_yn:'N',service_text:'영상 정보를 확인하여 주시기 바랍니다.',...info}}});
 await assert.rejects(freshVideo('85',async()=>{requests++;return data({});}),EpisodeUnavailable);
 assert.equal(requests,1);
 for(const info of [{overseas_yn:'N'},{required_login:'Y'},{required_payment:'Y'},{service_text:'로그인 필요'},{service_text:'일시적인 점검 중'}]){
  await assert.rejects(freshVideo('85',async()=>data(info)),e=>!(e instanceof EpisodeUnavailable));
 }
 await assert.rejects(freshVideo('85',async()=>{throw Error('제공 중단: unverified');}),e=>!(e instanceof EpisodeUnavailable));
});
