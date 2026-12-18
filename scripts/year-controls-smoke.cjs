// Isolated Electron exercise for both packaged downloaders. No browser or broadcast requests.
const {app}=require('electron'), fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const station=process.argv.includes('--mbc')?'mbc':'sbs',mbc=station==='mbc';
const tmp=fs.mkdtempSync(path.join(app.getPath('temp'),station+'-year-buttons-'));
app.setPath('userData',tmp);app.setPath('downloads',tmp);
process.env.LOCALAPPDATA=tmp;
const base=process.argv.includes('--packaged')?path.join(process.env[station.toUpperCase()+'_RELEASE'],'resources/app'):path.join(__dirname,'../tools/'+station+'-vod-downloader');
app.setAppPath(base);
const out=path.join(app.getPath('temp'),station+'-year-buttons.json');
const events=[];
let finished=false;
const finish=report=>{if(finished)return;finished=true;fs.writeFileSync(out,JSON.stringify({station,tmp,...report,events:report.ok?undefined:events.slice(-14)}));app.exit(report.ok?0:1);};
process.on('uncaughtException',error=>finish({ok:false,error:error.stack}));
process.on('unhandledRejection',error=>finish({ok:false,error:error.stack}));
require('electron').dialog.showErrorBox=(title,error)=>finish({ok:false,title,error});
const {OperaBridge}=require(path.join(base,'bridge.cjs'));
OperaBridge.prototype.start=async function(){
 this.lastSeen=Date.now()+120000;this.extensionVersion=mbc?'0.2.0':'0.2.2';
 if(mbc)this.official=true;else this.canSelectPage=true;
};
const started=[];
const neverRun=async job=>{started.push(job.id);job.status='다운로드';await new Promise(()=>{});};
if(mbc){
 const service=require(path.join(base,'official.cjs'));
 service.runOfficial=neverRun;service.publishedEpisodes=()=>new Set();
}else{
 require(path.join(base,'core.cjs')).freshVideo=async()=>({url:'http://127.0.0.1/unused',quality:'720p'});
 require(path.join(base,'process-runner.cjs')).runProcess=async(exe,args,job)=>neverRun(job);
}
const program={id:mbc?'1000794100000100000':'S01_V0000305532',title:'예약 시험',slug:'test'};
const episodes=['2010','2010','2010','2010','2011','2011','2012'].map((year,i)=>({
 id:String(11000000000+i),number:i+1,title:'테스트 '+(i+1),year,date:year+'-02-0'+(i+1),free:true,
 programId:program.id,programTitle:program.title,parentCode:program.id
}));
const jobs=episodes.map(ep=>({...ep,status:'중단',folder:tmp,workFolder:tmp,final:path.join(tmp,ep.id+'.mp4')}));
const settings=path.join(tmp,mbc?'official-v2.json':'annual-v1.json');
fs.writeFileSync(settings,JSON.stringify({program,episodes,jobs,folder:tmp,parallelPrograms:1,parallelEpisodes:2}));
setTimeout(()=>finish({ok:false,error:'timeout'}),45000);
app.on('browser-window-created',(_,win)=>{
 win.hide();
 const wc=win.webContents;
 wc.on('console-message',(_,details)=>events.push(details.message||String(details)));
 wc.on('did-finish-load',async()=>{
  events.push(wc.getURL());
  if(!wc.getURL().endsWith('/index.html'))return;
  const run=code=>{events.push(code);return wc.executeJavaScript(code);};
  const wait=async expr=>{for(let i=0;i<100;i++){
    if(await run(expr))return;await new Promise(r=>setTimeout(r,70));
   }throw Error(expr+' '+await run("JSON.stringify([$('message').textContent,state.jobs.map(j=>j.status)])"));};
  const click=async(y,a)=>{const selector=JSON.stringify('.yearRow[data-year="'+y+'"] [data-action="'+a+'"]');
   await wait("!!document.querySelector("+selector+")");
   await run("document.querySelector("+selector+").click()");};
  const n=mbc?1:2;
  try{
   win.setSize(mbc?930:950,680);
   await click('2010','resume');
   await wait("state.jobs.filter(j=>j.status==='다운로드').length==="+n);
   await click('2011','resume');
   await wait("state.jobs[5].status==='대기'");
   await click('2011','hold');
   await wait("state.jobs[4].status==='보류'&&state.jobs[5].status==='보류'");
   await click('2010','hold');
   await wait("state.jobs[3].status==='보류'");
   const stored=JSON.parse(fs.readFileSync(settings));
   assert.equal(stored.jobs.filter(j=>j.yearHeld).length,6-n);
   assert.equal(await run("state.jobs.filter(j=>j.status==='다운로드').length"),n);
   await click('2011','resumeHeld');
   await wait("state.jobs[5].status==='대기'");
   assert.equal(await run("state.jobs[3].status"),'보류');
   await click('2010','resumeHeld');
   await wait("state.jobs[3].status==='대기'");
   assert.equal(await run("state.jobs[6].status"),'중단');
   assert.equal(await run("state.jobs.filter(j=>j.status==='대기').length"),6-n);
   assert.equal(await run("document.body.scrollWidth>innerWidth+1||$('jobs').scrollWidth>$('jobs').clientWidth+1"),false);
   assert.deepEqual(started.slice().sort(),jobs.slice(0,n).map(j=>j.id));
   assert.equal(JSON.parse(fs.readFileSync(settings)).jobs.some(j=>j.yearHeld),false);
   finish({ok:true,uninterrupted:n,heldAndResumed:6-n});
  }catch(e){finish({ok:false,error:e.stack});}
 });
});
require(path.join(base,'main.cjs'));
