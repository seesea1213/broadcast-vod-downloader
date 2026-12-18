// Run with Electron. Isolated app profile, no Opera, no transfers.
const {app,BrowserWindow}=require('electron');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const tmp=fs.mkdtempSync(path.join(app.getPath('temp'),'mbc-local-ui-'));
app.setPath('userData',tmp);app.setPath('downloads',tmp);
const base=process.argv.includes('--packaged')?path.join(process.env.MBC_RELEASE||path.join(__dirname,'../../exports/MBC_Opera_VOD_v'+require('./package.json').version.replaceAll('.','_')),'resources/app'):__dirname;
const {OperaBridge}=require(path.join(base,'bridge.cjs'));
const auto=require(path.join(base,'official.cjs')),seen=[];
OperaBridge.prototype.start=async function(){this.lastSeen=Date.now()+60000;this.official=true;this.qualitySelection=true;this.extensionVersion='0.2.1';};
OperaBridge.prototype.officialTask=()=>{throw Error('unexpected Opera request');};
auto.publishedEpisodes=()=>new Set();
auto.runOfficial=async (job,options)=>{seen.push([job.year,job.downloadId,options.qualityMode]);job.status='완료';};
const sample=require('./official.cjs').sortRows(Array.from({length:1008},(_,n)=>require('./core.cjs').episode({
  ContentId:String(1000794103407100000n+BigInt(n)),ContentNumber:n+1,ContentTitle:'화면 검사',BroadDate:(n<25?2006:2007+Math.floor((n-25)/49))+'-05-10',
  ProgramId:'1000794100000100000',DownItemId:'1577515'
})));
const program={id:'1000794100000100000',title:'라디오스타'};
const jobs=sample.slice(0,-1).map((e,i)=>({...e,status:i<25?'완료':'중단',programTitle:program.title,programId:program.id,folder:tmp,final:path.join(tmp,e.id+'.mp4')}));
Object.assign(jobs[25],{since:1,downloadId:33});
fs.writeFileSync(path.join(tmp,'official-v2.json'),JSON.stringify({episodes:sample,program,folder:tmp,jobs}));
const result=path.join(__dirname,'../../exports/ui-official-result.json');
const finish=value=>{fs.writeFileSync(result,JSON.stringify(value));app.exit(value.ok?0:1);};
setTimeout(()=>finish({ok:false,reason:'timeout'}),18000);
app.on('browser-window-created',(event,win)=>{
  win.hide();const wc=win.webContents;
  wc.on('did-finish-load',async()=>{
    try{
      const run=code=>wc.executeJavaScript(code);
      await new Promise(r=>setTimeout(r,900));
      const count=await run("document.querySelectorAll('.episode').length");
      assert.equal(count,1008);
      const selection=await run("(()=>{const y=document.getElementById('year');y.value='2007';y.dispatchEvent(new Event('change'));document.getElementById('all').click();return document.querySelectorAll('.episode input:checked').length})()");
      assert.equal(selection,49);
      const checks=await run("({overflow:document.body.scrollWidth>innerWidth+1,jobs:document.querySelectorAll('.group').length,startDisabled:document.getElementById('start').disabled})");
      if(process.argv.includes('--capture'))fs.writeFileSync(path.join(__dirname,'../../exports/ui-official.png'),(await wc.capturePage()).resize({width:940}).toPNG());
      if(checks.overflow)throw Error(await run("JSON.stringify([innerWidth,document.body.scrollWidth,Array.from(document.querySelectorAll('*')).filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(e=>e.id||e.className)])"));
      assert.deepEqual(checks,{overflow:false,jobs:1,startDisabled:false});
      const wait=async expr=>{for(let i=0;i<80;i++){if(await run(expr))return;await new Promise(r=>setTimeout(r,100));}throw Error('timeout '+expr+' '+await run("$('message').textContent"));};
      assert.equal(await run("$('qualityMode').value"),'auto');
      await run("$('qualityMode').value='high';$('qualityMode').dispatchEvent(new Event('change'))");
      await wait("state.qualityMode==='high'&&!$('qualityMode').disabled");
      assert.equal(JSON.parse(fs.readFileSync(path.join(tmp,'official-v2.json'))).qualityMode,'high');
      await run("document.querySelector('.yearRow button[title^=\"2007년\"]').click()");
      await wait("state.jobs.filter(j=>j.status==='완료').length===74&&!state.active");
      assert.equal(seen.length,49);assert.deepEqual(seen[0],['2007',33,'high']);
      assert.ok(seen.every(([year,,mode])=>year==='2007'&&mode==='high'));
      assert.equal(await run("state.jobs.slice(74).every(j=>j.status==='중단')"),true);
      await run("(()=>{const y=$('year');y.value='2008';y.dispatchEvent(new Event('change'));document.querySelector('.episode input').click();$('start').click();$('accept').click();})()");
      await wait("state.jobs.filter(j=>j.status==='완료').length===75&&!state.active");
      assert.equal(seen.length,50);assert.equal(seen.at(-1)[0],'2008');
      finish({ok:true,count,selection,...checks,yearOnly:49,partial:1,quality:seen.at(-1)[2]});
    }catch(e){finish({ok:false,reason:e.message});}
  });
});
require(path.join(base,'main.cjs'));
