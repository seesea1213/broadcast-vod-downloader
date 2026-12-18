// Metadata only. Exercise the same Electron network stack used by the app.
const {app,session}=require('electron'),fs=require('node:fs'),path=require('node:path');
const core=require('./core.cjs'),official=require('./official.cjs');
app.setName('ODK metadata verification');
app.whenReady().then(async()=>{
 const net=session.fromPartition('test-odk-meta'),report={checks:[]};
 const fetchText=async(url,opts={})=>{
  const response=await net.fetch(url,{...opts,credentials:'omit',signal:AbortSignal.timeout(18000)});
  if(!response.ok)throw Error('HTTP '+response.status);
  return response.text();
 };
 const get=async url=>JSON.parse(await fetchText(url,{headers:core.apiHeaders()}));
 const verify=async slug=>{
  const check={slug};report.checks.push(check);
  try{
   const program=await core.discover('https://www.ondemandkorea.com/player/vod/'+slug,get);
   check.program=program.title;check.partner=program.partner;check.station=official.providerFor(program)?.label;
   const data=core.result(await get(core.API+'/program/'+slug+'/episodes/?kind=series%2Cadditional&page=1&page_size=10'));
   const rows=data.results.slice(0,10).map(r=>core.episode(r,program)),cache={};
   const result=await official.enrichTitles(program,rows,cache,fetchText);
   Object.assign(check,result);check.first=core.episodeFileName(rows[0]);check.original=rows[0].odkTitle;
   check.sample=rows.find(r=>r.officialDate)?.title;check.source=rows[0].titleSource;
   if(!result.official)check.stationSample=Object.values(cache)[0]?.records?.slice(0,2);
  }catch(error){check.error=error.message;}
 };
 for(const pair of [['living-in-nature','a-story-about-the-day-3'],['mbc-pd-note-1','in-depth-60-minutes-1'],['true-story-1','docu-insight-1']])await Promise.all(pair.map(verify));
 if(new Set(report.checks.filter(x=>x.official>0).map(x=>x.station)).size!==4)report.error='Some broadcasters could not be verified';
 fs.writeFileSync(path.resolve(__dirname,'../../exports/odk-broadcaster-check.json'),JSON.stringify(report,null,2));
 app.exit(report.error?1:0);
});
