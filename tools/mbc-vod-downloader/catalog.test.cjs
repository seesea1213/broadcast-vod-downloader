const {test}=require('node:test'),assert=require('node:assert/strict');
const {createCatalogReader,catalogURL}=require('./catalog.cjs');
const listURL='https://playvod.imbc.com/api/ContentList_Templete?programId=1000836100000100000';
test('public episode metadata loads without invoking the Opera network',async()=>{
 const calls=[],bridge={requestJSON:()=>{throw Error('unexpected Opera request');},requestText:()=>{throw Error('unexpected Opera request');}};
 const reader=createCatalogReader(bridge,{fetchImpl:async(url,options)=>{calls.push({url,options});return new Response(url===listURL?JSON.stringify({ContList:[{ContentId:'1000836101127100000'}]}):'<script>var programId="1000836100000100000";</script>');}});
 assert.equal((await reader.json(listURL)).ContList.length,1);
 assert.match(await reader.text('https://playvod.imbc.com/Templete/VodView?bid=1000836101127100000'),/programId/);
 assert.ok(calls.every(c=>c.options.credentials==='omit'));
 assert.equal(catalogURL('https://mediaapi.imbc.com/Player/PlayURLUtil?broadcastId=1'),false);
 await assert.rejects(reader.json('https://mediaapi.imbc.com/Player/PlayURLUtil?broadcastId=1'),/공개/);
});
test('blocked or malformed public metadata falls back to the existing Opera path',async()=>{
 let calls=0;const expected={ContList:[]},bridge={requestJSON:async()=>{calls++;return expected;}};
 for(const fetchImpl of [async()=>new Response('Forbidden',{status:403}),async()=>new Response('{}')]){
  assert.equal(await createCatalogReader(bridge,{fetchImpl}).json(listURL),expected);
 }
 assert.equal(calls,2);
 const broken=createCatalogReader({requestJSON:async()=>{throw Error('Opera 목록 네트워크 실패');}},{fetchImpl:async()=>new Response('Forbidden',{status:403})});
 await assert.rejects(broken.json(listURL),e=>/회차 목록/.test(e.message)&&/403/.test(e.message)&&/Opera 목록/.test(e.message));
});
test('public lookup abort never falls through into a second Opera request',async()=>{
 const ctl=new AbortController();let browserCalled=false;
 const reader=createCatalogReader({requestJSON:()=>browserCalled=true},{fetchImpl:async()=>{ctl.abort();throw Error('stopped');}});
 await assert.rejects(reader.json(listURL,ctl.signal),/중단/);assert.equal(browserCalled,false);
});
