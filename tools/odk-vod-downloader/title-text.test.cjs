const {test}=require('node:test'),assert=require('node:assert/strict');
const core=require('./core.cjs'),official=require('./official.cjs'),{createTitleCoordinator}=require('./title-coordinator.cjs');
const program={title:'나는 자연인이다',slug:'living-in-nature'};
const row=(title='739회',date='2026-12-14')=>core.episode({id:1,number:739,title,release_date:date},program);
test('generic programme/episode variants trigger official lookup rather than masquerading as subtitles',()=>{
 for(const title of ['739회','제739회','E739','Episode 739','나는 자연인이다 739회','739회 나는 자연인이다','나는 자연인이다','  나는 자연인이다 제739회  ']){
  const ep=row(title);assert.equal(ep.hasEpisodeTitle,false,title);assert.equal(ep.title,'739회 나는 자연인이다',title);
 }
 for(const title of ['739회 무소의 뿔처럼','나는 자연인이다 739회 - 무소의 뿔처럼','E739 무소의 뿔처럼'])assert.equal(row(title).title,'739회 무소의 뿔처럼');
});
test('ODK and cached official titles decode nested/named entities and remove a duplicate episode prefix',()=>{
 const ep=row('739회 삶 &amp;#8212; &ldquo;자연&rdquo; &#x2013; 이야기');
 assert.equal(ep.title,'739회 삶 — “자연” – 이야기');
 const rows=[row()];official.applyTitles(program,rows,[{number:739,title:'739회 자연 &mdash; 이야기',date:'2026.12.14'}],'MBN');
 assert.equal(core.episodeFileName(rows[0]),'739회 자연 — 이야기 (2026.12.14)');
 assert.doesNotThrow(()=>official.parseSBS({list:[{content:{contentnumber:1,contenttitle:'&#1114112; &#xD800;'},broaddate:'2026-12-14'}]}));
});
test('dates keep their literal calendar day and reject malformed dates; official generic titles are ignored',()=>{
 assert.equal(row('739회','2026-12-14T23:30:00-08:00').date,'2026-12-14');
 assert.equal(row('739회','2026-02-30').date,'');
 const rows=[row()];official.applyTitles(program,rows,[{number:739,title:'나는 자연인이다 739회',date:'2026-12-14'}]);assert.equal(rows[0].titleSource,'프로그램명');
 const ambiguous=[row()];official.applyTitles(program,ambiguous,[{number:739,title:'하나',date:'2026-12-13'},{number:739,title:'둘',date:'2026-12-15'}]);assert.equal(ambiguous[0].titleSource,'프로그램명');
});
test('aborted lookup does not poison retry backoff and another caller can complete immediately',async()=>{
 const cache={},controller=new AbortController();let calls=0;
 const fetch=async(url,{signal})=>{if(++calls===1)return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));return '<li><span class="tlt">자연의 힘</span><span class="pg_review_name">739회</span><span class="pg_review_air_date">2026.12.14</span></li>';};
 const fill=createTitleCoordinator(cache,fetch),first=fill(program,[row()],controller.signal),rows=[row()],second=fill(program,rows);
 controller.abort();await assert.rejects(first);await second;assert.equal(calls,2);assert.equal(rows[0].title,'739회 자연의 힘');
});
test('cancelling a waiting title lookup leaves the active caller running and empty responses are not cached as fresh',async()=>{
 let finish;const cache={},fill=createTitleCoordinator(cache,async()=>new Promise(r=>finish=r));
 const first=fill(program,[row()]),controller=new AbortController(),second=fill(program,[row()],controller.signal);controller.abort();await assert.rejects(second);finish('');await first;
 assert.equal(cache['mbn-natural'].updatedAt,0);
});
