const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const c=require('./core.cjs'),fixture=n=>JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures',n),'utf8'));
test('MBC subtitle, exact long ID, and broadcast day become filename',()=>{
 const ep=c.episode(fixture('list.json').ContList[1]);assert.equal(ep.id,'1000836101127100000');assert.equal(ep.title,'1532회 시험 부정과 브로커들');assert.equal(c.episodeFileName(ep),'1532회 시험 부정과 브로커들 (2026.12.08)');
 const raw=fixture('list.json').ContList[1];assert.equal(c.episode({...raw,ContentTitle:''}).title,'1532회 PD 수첩');
});
test('programme main and episode view resolve to same programme, using official title',async()=>{
 const api=async()=>fixture('list.json');
 for(const file of ['program.html','view.html']){
  const result=await c.discover(file==='program.html'?'https://program.imbc.com/pdnote':'https://playvod.imbc.com/Templete/VodView?bid=1000836101127100000',api,async()=>fs.readFileSync(path.join(__dirname,'fixtures',file),'utf8'));
  assert.equal(result.id,'1000836100000100000');assert.equal(result.title,'PD 수첩');
 }
});
test('list paging preserves exact IDs and rejects repeated pages',async()=>{
 const data=fixture('list.json');let index=0;
 const rows=await c.listAll({id:'1000836100000100000'},async()=>({TotalCount:2,ContList:[data.ContList[index++]]}));assert.equal(rows.length,2);
 await assert.rejects(c.listAll({id:'1000836100000100000'},async()=>({ContList:[data.ContList[0]]})),/반복/);
});
test('actual overseas response is explicit, and preview is never saved as full programme',()=>{
 assert.throws(()=>c.resolveVideo(fixture('play.json')),/지역 제한/);
 assert.throws(()=>c.resolveVideo({Msg:'OK',ItemType:'VOD_3M',MediaURL:'https://cdn.test/preview.m3u8'}),/미리보기/);
 assert.throws(()=>c.resolveVideo({Msg:'OK',ItemType:'CLIP',MediaURL:'https://cdn.test/clip.mp4'}),/본편/);
 const url='https://cdn.test/a.m3u8?token=exact';assert.equal(c.resolveVideo({Msg:'OK',ItemType:'VOD',MediaURL:url,IsAdYN:'Y',PlayTime:'3000'}).url,url);
});
test('MBC selects offered full quality and falls back when a higher quality is preview only',async()=>{
 const ep=c.episode(fixture('list.json').ContList[1]),requests=[];
 const api=async url=>{
  requests.push(url);if(new URL(url).pathname.endsWith('/PlayerUtil'))return {Msg:'OK',MediaItemList:[{IconType:'HD',ItemId:'10'},{IconType:'MD',ItemId:'20'}]};
  return {Msg:'OK',ItemType:new URL(url).searchParams.get('itemid')==='10'?'VOD_3M':'VOD',MediaURL:'https://cdn.test/mbc.m3u8',PlayTime:3000};
 };
 const v=await c.freshVideo(ep,async()=>fs.readFileSync(path.join(__dirname,'fixtures/view.html'),'utf8'),api);assert.equal(v.quality,'고화질');assert.equal(requests.length,3);
});
test('native fragments and MP4 remux have no encoding step',()=>{const args=c.downloadArgs('https://cdn.test/mbc.m3u8','a.%(ext)s','C:/ffmpeg.exe');assert.ok(args.includes('--proxy='));assert.equal(args[args.indexOf('-N')+1],'8');assert.ok(args.includes('--remux-video'));});
