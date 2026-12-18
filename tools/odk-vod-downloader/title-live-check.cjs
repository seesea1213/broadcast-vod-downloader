// Isolated session; only metadata is fetched, no broadcast video or signed URL is saved.
const {app,session}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const core=require('./core.cjs'),official=require('./official.cjs');
const report={started:new Date().toISOString(),checks:[]};
app.setName('ODK title isolated check');
app.whenReady().then(async()=>{
 try{
  const net=session.fromPartition('odk-title-isolated'),signal=AbortSignal.timeout(55000);
  const fetchText=async(url,options={})=>{const r=await net.fetch(url,{...options,signal:options.signal||signal,credentials:'omit'});if(!r.ok)throw Error('Metadata HTTP '+r.status);return r.text();};
  const get=async url=>JSON.parse(await fetchText(url,{headers:core.apiHeaders()}));
  const cache=JSON.parse(fs.readFileSync(path.join(__dirname,'official-titles.json'),'utf8'));
  for(const slug of ['living-in-nature','a-story-about-the-day-3']){
   const program=await core.discover('https://www.ondemandkorea.com/player/vod/'+slug,get);
   const raw=core.result(await get(core.API+'/program/'+slug+'/episodes/?kind=series%2Cadditional&page=1&page_size=50'));
   const rows=raw.results.map(r=>core.episode(r,program)),provider=official.providerFor(program);
   const titles=await official.enrichTitles(program,rows,cache,fetchText,()=>{},signal);
   assert.equal(rows.length,50);assert.ok(rows.every(e=>e.title&&!/&(?:#\d+|#x[\da-f]+|mdash|ndash);/i.test(e.title)));
   const number=slug==='living-in-nature'?739:251,sample=rows.find(e=>e.number===number);assert.ok(sample);assert.match(sample.title,/무소의 뿔처럼 자연인 윤흥기|1970 남영호 - 56년 간의 SOS/);
   const generic=[{...sample,hasEpisodeTitle:false,title:sample.number+'회',titleSource:'프로그램명'}];
   await official.enrichTitles(program,generic,{},fetchText,()=>{},signal);assert.match(generic[0].titleSource,/공식/);assert.equal(generic[0].title,sample.title);
   report.checks.push({program:program.title,episodes:rows.length,official:titles.official,fallback:titles.fallback,sample:core.episodeFileName(sample),sampleSource:sample.titleSource,provider:provider.label,freshOfficialLookup:'PASS',lookupError:titles.error||null});
  }
 }catch(e){report.error=e.stack;process.exitCode=1;}
 finally{fs.writeFileSync(path.resolve(__dirname,'../../exports/odk-title-live-check.json'),JSON.stringify(report,null,2));app.exit(process.exitCode||0);}
});
