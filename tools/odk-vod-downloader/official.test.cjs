const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const core=require('./core.cjs'),o=require('./official.cjs');
const html=fs.readFileSync(path.join(__dirname,'fixtures/mbn-titles.html'),'utf8');
const sbs=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/sbs-tail-titles.json'),'utf8'));
test('real MBN full-episode entries provide natural-person name, date and VOD source',()=>{
 const records=o.parseMBN(html);assert.equal(records.length,20);assert.equal(records[0].number,739);assert.equal(records[0].title,'무소의 뿔처럼 자연인 윤흥기');assert.equal(records[0].date,'2026-12-14');assert.match(records[0].source,/\/592\/3166\//);
});
test('matching official titles take priority over both generic and existing ODK subtitles',()=>{
 const program={slug:'living-in-nature',title:'나는 자연인이다'};
 const rows=[core.episode({id:1,number:739,title:'739회',release_date:'2026-12-14'},program),core.episode({id:2,number:738,title:'ODK에 이미 있는 제목',release_date:'2026-12-07'},program)];
 o.applyTitles(program,rows,o.parseMBN(html),'MBN');assert.equal(core.episodeFileName(rows[0]),'739회 무소의 뿔처럼 자연인 윤흥기 (2026.12.14)');assert.equal(rows[0].titleSource,'MBN 공식');assert.equal(rows[1].title,'738회 다시, 이 계절을 살다 자연인 이영수');
});
test('recent generic SBS/ODK episode is matched against the correct current season, not an old season',()=>{
 const p={slug:'a-story-about-the-day-3',title:'꼬리에 꼬리를 무는 그날 이야기'};
 const rows=[core.episode({id:1,number:251,title:'251회',release_date:'2026-12-10'},p)];
 assert.equal(o.providerFor(p).programId,'S01_P457619085');o.applyTitles(p,rows,o.parseSBS(sbs),'SBS');assert.equal(rows[0].title,'251회 1970 남영호 - 56년 간의 SOS');
 const old=[core.episode({id:2,number:251,title:'251회',release_date:'2020-12-10'},p)];o.applyTitles(p,old,o.parseSBS(sbs),'SBS');assert.equal(old[0].title,'251회 꼬리에 꼬리를 무는 그날 이야기');
});
test('official-source failure falls back to programme title without preventing download naming',async()=>{
 const p={slug:'living-in-nature',title:'나는 자연인이다'},rows=[core.episode({id:1,number:739,title:'739회',release_date:'2026-12-14'},p)];
 const r=await o.enrichTitles(p,rows,{},async()=>{throw Error('network unavailable');});assert.equal(r.fallback,1);assert.equal(core.episodeFileName(rows[0]),'739회 나는 자연인이다 (2026.12.14)');
});
