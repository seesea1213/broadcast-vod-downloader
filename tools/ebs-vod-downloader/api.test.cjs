const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const a=require('./api.cjs'),m=require('./media.cjs'),catalog=require('./catalog.json');
const annual=require('./annual.cjs');
function output(p,ep){
 const root=annual.rootPath(p,{folder:'root',programFolders:{}});
 return annual.plan(annual.sortRows([ep])[0],p,root,{}).final;
}
const doc=catalog.find(x=>x.course==='BP0PAPB0000000005');
function row(program,group,title){
 return a.episodes('<a href="/docuprime/vodReplayView?courseId='+program.course+'&stepId='+(group?.step||program.step)+'&lectId=60797844"><strong class="tit_info ellipsis">'+title+'</strong><span class="date_info">2026.12.15</span></a>',program,group)[0];
}
test('EBS documentaries keep series and part without repeated prefixes',()=>{
 for(const [series,part,expected] of [['한지','1부-결','한지 1부-결'],['AI 사피엔스','AI 사피엔스 4부 기억의 형태','AI 사피엔스 4부 기억의 형태']]){
  const ep=row(doc,{step:'60061269',title:series},part);
  assert.equal(output(doc,ep),path.join('root','다큐프라임','2026','2026-12-15 EBS 다큐프라임 '+expected+'.mp4'));
 }
 const e=row(catalog.find(x=>x.course==='40055297'),{step:'60061292',title:'특집 다큐- 청춘, 경로의 재구성'},'5부 청년');
 assert.equal(e.series,'특집 다큐 - 청춘, 경로의 재구성');
});
test('standalone episode titles are safe on Windows',()=>{
 const ep=row(catalog.find(x=>x.course==='40055298'),null,'예(禮)의 쓸모 : A &amp;#8211; B');
 assert.equal(output(catalog.find(x=>x.course==='40055298'),ep),path.join('root','특집 다큐 단편선','2026','2026-12-15 예(禮)의 쓸모 ： A – B.mp4'));
 assert.equal(m.safeTitle('..'),'제목 없음');
});
test('world trip grouping is independent of order and selected items',()=>{
 const p=catalog[0],rows=['14','15','16','17','10'].map((day,i)=>({id:String(i),title:'중국고사유랑遊浪3-'+day,page:p.url,date:'2026.12.'+day}));
 const result=a.arrange(p,rows);
 assert.equal(result[3].series,'중국고사유랑遊浪3-17');assert.notEqual(result[4].seriesId,result[0].seriesId);
 assert.equal(output(p,result[0]),path.join('root',p.title,'2026','2026-12-17 중국고사유랑遊浪3-17.mp4'));
});
test('reject previews, unrelated pages and select highest full quality',()=>{
 const page='var tastingYn = "N";lectId:"100";'+[480,1080,720].map(n=>"{code: 'M20', label: '고화질("+n+"p)', src: 'https://example.ebs.co.kr/"+n+".mp4?x=y'}").join(',');
 const ep={id:'100'};
 assert.equal(a.parseVideo(page,ep).height,1080);
 assert.throws(()=>a.parseVideo(page.replace('"N"','"Y"'),ep),/미리보기/);
 assert.throws(()=>a.parseVideo(page.replaceAll('?x=y','?end=300'),ep),/미리보기/);
 assert.throws(()=>a.parseVideo(page,{id:'101'}),/다릅니다/);
 assert.throws(()=>a.parseVideo(page.replaceAll('example.ebs.co.kr','example.org'),ep));
});

test('지식채널e thumbnail and replay link map to one dated MP4 under the programme and year',()=>{
 const p=catalog.find(x=>x.kind==='jisike');
 const href='/jisike/vodReplayView?siteCd=JE&prodId=352&courseId=BP0PAPB0000000009&stepId=01BP0PAPB0000000009&lectId=60797904';
 const h='<a href="'+href+'"><img alt="썸네일"></a><a href="'+href+'"><p class="tit">누군가의 소중한 가족이 통화합니다</p><p class="view">4490화 | 2026년12월16일 방송</p></a>';
 const e=a.episodes(h+h,p);
 assert.equal(e.length,1);
 assert.equal(e[0].number,'4490');assert.equal(e[0].date,'2026.12.16');
 assert.equal(a.resolveProgram(p.url,catalog),p);
 assert.equal(output(p,e[0]),path.join('root','지식채널e','2026','2026-12-16 누군가의 소중한 가족이 통화합니다.mp4'));
 assert.equal(require('./bridge.cjs').replayURL(e[0].page),e[0].page);
});
