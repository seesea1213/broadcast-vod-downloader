const {test}=require('node:test'),assert=require('node:assert/strict');
const core=require('./core.cjs'),official=require('./official.cjs'),{parseMBC,parseKBS}=require('./broadcasters.cjs');
const program={title:'PD수첩',partner:'mbc'};
test('a KBS listing without episode numbers only supplies a unique exact-date subtitle',()=>{
 const p={title:'다큐 인사이트'},r=core.episode({number:2197,release_date:'2026-12-03',title:'2026-12-03'},p);
 const data=parseKBS({data:[{program_planned_date:'20261203',program_subtitle:'다큐 제목',program_sequence_number:null}]});
 official.applyTitles(p,[r],data,'KBS');assert.equal(core.episodeFileName(r),'2197회 다큐 제목 (2026.12.03)');
 official.applyTitles(p,[r],[{...data[0],date:'2026-12-02'}],'KBS');assert.equal(r.title,'2197회 다큐 인사이트');
 official.applyTitles(p,[r],[...data,{...data[0],title:'다른 제목'}],'KBS');assert.equal(r.titleSource,'프로그램명');
});
const episode=(number=1533,date='2026-12-16')=>core.episode({id:42,title:'ODK 제목',release_date:date,number},program);
const records=parseMBC({ContList:[{ContentNumber:'1533',ContentTitle:'[1533회] 국악계 &#8212; 침묵',BroadDate:'2026-12-15',ContentId:'123'}]});
test('programme directory resolves whitespace and punctuation and rejects conflicting broadcasters',()=>{
 for(const [title,label] of [['실화 탐사대','MBC'],['PD수첩','MBC'],['다큐인사이트','KBS'],['TV 동물농장','SBS'],['알토란','MBN']])assert.equal(official.providerFor({title}).label,label);
 assert.equal(official.providerFor({...program,partner:'kbs'}),null);
 assert.equal(official.providerFor({title:'PD수첩 시즌99'}),null);
});
test('official title and original air date win even when ODK already has a title, repeatedly',()=>{
 const ep=episode();
 for(let n=0;n<2;n++){
  official.applyTitles(program,[ep],records,'MBC');
  assert.equal(core.episodeFileName(ep),'1533회 국악계 — 침묵 (2026.12.15)');
  assert.equal(ep.odkDate,'2026-12-16');assert.equal(ep.titleSource,'MBC 공식');
 }
 official.applyTitles(program,[ep],[]);assert.equal(core.episodeFileName(ep),'1533회 ODK 제목 (2026.12.16)');
});
test('missing number uses a unique exact day only, a conflicting episode number never matches',()=>{
 const ep=episode('', '2026-12-15'),other=episode(1532,'2026-12-15');
 official.applyTitles(program,[ep,other],records,'MBC');
 assert.equal(ep.number,1533);assert.equal(other.titleSource,'ODK');
 official.applyTitles(program,[ep],[...records,{...records[0],number:1534}],'MBC');
 assert.equal(ep.number,'');assert.equal(ep.titleSource,'ODK');
});
test('KBS compact dates and parts are preserved and two parts are not confused',()=>{
 const p={title:'추적 60분'},rows=parseKBS({data:[1,2].map(part_number=>({program_sequence_number:'01484',program_planned_date:'20261211',program_subtitle:'<복지> 이야기',part_number}))});
 const e=core.episode({number:1484,title:'1484회',release_date:'2026-12-11',part:2},p);
 official.applyTitles(p,[e],rows,'KBS');assert.equal(core.episodeFileName(e),'1484회 복지 이야기 (2부) (2026.12.11)');
});
test('two-page official lookup also fetches already-titled episodes and reuses cached data',async()=>{
 let calls=0;
 const load=async url=>{
  const page=Number(new URL(url).searchParams.get('curPage'));calls++;
  return JSON.stringify({TotalCount:2,ContList:[{ContentNumber:1535-page,ContentTitle:'방송사 제목',BroadDate:page===1?'2026-12-22':'2026-12-15',ContentId:page}]});
 };
 const cache={};for(let i=0;i<2;i++){
  const ep=episode();await official.enrichTitles(program,[ep],cache,load);assert.equal(ep.title,'1533회 방송사 제목');
 }
 assert.equal(calls,2);
});
test('unknown programme and failed lookups keep an ODK subtitle and date',async()=>{
 for(const p of [program,{title:'미등록 방송'}]){
  const ep=episode();await official.enrichTitles(p,[ep],{},async()=>{throw Error('timeout');});
  assert.equal(core.episodeFileName(ep),'1533회 ODK 제목 (2026.12.16)');
 }
});
