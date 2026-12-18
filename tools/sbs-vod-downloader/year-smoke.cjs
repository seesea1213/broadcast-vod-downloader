// Isolated Electron integration: synthetic local HLS, mocked SBS catalogue, no live transfers.
const {app}=require('electron'),path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),http=require('node:http');
const base=process.argv.includes('--packaged')?path.join(process.env.SBS_RELEASE||path.join(__dirname,'../../exports/SBS_FreeVOD_v'+require('./package.json').version.replaceAll('.','_')),'resources/app'):__dirname;
const tmp=fs.mkdtempSync(path.join(process.env.SBS_TEST_DIR||app.getPath('temp'),'sbs-year-smoke-'));
app.setPath('userData',tmp);app.setPath('downloads',tmp);
const report=path.join(__dirname,'../../exports/sbs-year-smoke.json');
const finish=data=>{fs.writeFileSync(report,JSON.stringify({...data,tmp}));app.exit(data.ok?0:1);};
const server=http.createServer((req,res)=>{
  const f=path.join(tmp,path.basename(req.url));
  if(!/\.(?:ts|m3u8)$/.test(f)||!fs.existsSync(f)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',f.endsWith('ts')?'video/mp2t':'application/vnd.apple.mpegurl');
  res.setHeader('Content-Length',fs.statSync(f).size);if(f.endsWith('s00.ts'))setTimeout(()=>fs.createReadStream(f).pipe(res),1400);
  else if(f.endsWith('s03.ts'))setTimeout(()=>fs.createReadStream(f).pipe(res),2800);
  else fs.createReadStream(f).pipe(res);
});
const {OperaBridge}=require(path.join(base,'bridge.cjs')),core=require(path.join(base,'core.cjs'));
const annual=require(path.join(base,'annual.cjs')),runner=require(path.join(base,'process-runner.cjs'));
const run=runner.runProcess,requests=[];
let failOnce=true;
runner.runProcess=async(exe,args,j,...rest)=>{
  if(exe.endsWith('yt-dlp.exe')){
    assert.equal(args[args.indexOf('-N')+1],'8');
    requests.push(j.id);
    if(failOnce && j.id==='22000000003'){failOnce=false;throw Error('NETWORK_FAILED');}
  }
  return run(exe,args,j,...rest);
};
const id='S01_V0000330171',program={title:'런닝맨',id,slug:'runningman'};
const rows=['2012-01-01','2011-07-10','2010-01-01','2011-01-01'].map((date,i)=>({id:String(22000000000+i),title:'모의 '+i+'회',number:i,date,free:true}));
const options={folder:path.join(tmp,'SBS'),programFolders:{},names:{},completed:{}};
const state={program,episodes:annual.catalogue(rows,program,options,new Set()),jobs:[]};
annual.queueSelected(state,options,state.episodes.map(e=>e.id),new Set());
state.jobs[0].status='완료';fs.mkdirSync(state.jobs[0].folder,{recursive:true});fs.writeFileSync(state.jobs[0].final,'existing');
options.completed[state.jobs[0].id]=state.jobs[0].final;
const unavailable='22000000004',legacy='22000000005',lookups=[];
function unavailableJob(id){
 const source=state.jobs[1];
 return {...source,id,number:85,date:'2011-01-01',final:path.join(source.folder,id+'.mp4')};
}
state.jobs.splice(1,0,unavailableJob(unavailable));
state.jobs.push({...unavailableJob(legacy),status:'실패',detail:'제공 중단: 영상 정보를 확인하여 주시기 바랍니다.'});
fs.writeFileSync(path.join(tmp,'annual-v1.json'),JSON.stringify({...options,...state}));
OperaBridge.prototype.start=async function(){
  this.canSelectPage=true;this.lastSeen=Date.now()+120000;
  execFileSync(path.join(base,'bin','ffmpeg.exe'),['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc=size=128x72:rate=5','-t','4','-pix_fmt','yuv420p','-c:v','libx264','-g','5','-f','hls','-hls_time','1','-hls_segment_filename','s%02d.ts','fixture.m3u8'],{cwd:tmp,windowsHide:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
};
OperaBridge.prototype.requestPage=async()=>({url:'https://programs.sbs.co.kr/enter/runningman/main'});
core.discover=async()=>program;core.listAll=async()=>rows;
const originalLookup=core.freshVideo;
core.freshVideo=async id=>{
  if([unavailable,legacy].includes(id)){
    lookups.push(id);
    return originalLookup(id,async()=>({vod:{info:{service_yn:'N',service_text:'영상 정보를 확인하여 주시기 바랍니다.'}}}));
  }
  return ({url:'http://127.0.0.1:'+server.address().port+'/fixture.m3u8',quality:'fixture'});
};
setTimeout(()=>finish({ok:false,error:'Timeout'}),90000);
app.on('browser-window-created',(_,win)=>{
  win.hide();
  const wc=win.webContents;
  wc.on('did-finish-load',async()=>{
    const run=code=>wc.executeJavaScript(code);
    const wait=async expr=>{for(let i=0;i<210;i++){if(await run(expr))return;await new Promise(r=>setTimeout(r,160));}
      throw Error(expr+' '+await run("JSON.stringify(state.jobs.map(j=>[j.status,j.detail]))"));};
    try{
      await wait("document.querySelectorAll('.episode').length===4");
      assert.equal(await run("$('year').options[1].value"),'2010');
      await run("$('speedPreset').click()");await wait("state.concurrent===16");
      await run("$('speedPreset').click()");await wait("state.concurrent===8");
      assert.equal(await run("$('speed').textContent.includes('8개')"),true);
      await run("$('load').click()");await wait("state.revision===1");
      assert.equal(await run("document.querySelector('.episode input').disabled"),true);
      await run("$('year').value='2011';$('year').dispatchEvent(new Event('change'));$('all').click()");
      assert.equal(await run("selected.size"),2);
      await run("$('search').value='모의 1';$('search').dispatchEvent(new Event('input'))");
      assert.equal(await run("selected.size"),0);
      await run("document.querySelector('.episode .meta').click()");
      assert.equal(await run("selected.size"),1);
      await run("document.querySelector('.yearRow button[title^=\"2011년\"]').click()");
      await wait("state.savedBps>0 && $('speed').textContent.includes('iB/s')");
      const speed=await run("$('speed').textContent");
      await wait("state.jobs.filter(j=>j.status==='완료').length===3&&!state.active");
      assert.ok(requests.indexOf('22000000001')<requests.lastIndexOf('22000000003')); // second started before the retry
      assert.deepEqual([...requests].sort(),['22000000001','22000000003','22000000003']);
      const saved=JSON.parse(fs.readFileSync(path.join(tmp,'annual-v1.json')));
      assert.equal(saved.jobs[4].status,'중단');
      assert.deepEqual(lookups,[unavailable]);
      for(const idx of [1,5]){
        const skip=saved.jobs[idx];assert.equal(skip.status,'건너뜀');assert.match(skip.detail,/^제공 중단:/);
        assert.equal(saved.completed[skip.id],undefined);assert.ok(!fs.existsSync(skip.final));
      }
      await run("document.querySelector('.yearRow[data-year=\"2011\"] details').open=true");
      await wait("document.querySelectorAll('.retrySkipped').length===2");
      await run("document.querySelector('[data-episode=\"22000000005\"] .retrySkipped').click()");
      for(let i=0;i<40&&lookups.length<2;i++)await new Promise(r=>setTimeout(r,100));
      assert.deepEqual(lookups,[unavailable,legacy]);
      assert.equal(fs.readFileSync(saved.jobs[0].final,'utf8'),'existing');
      for(const j of saved.jobs.slice(2,4))assert.ok(fs.statSync(j.final).size>5000);
      assert.equal(await run('document.body.scrollWidth>innerWidth+1'),false);
      finish({ok:true,speed,requests,lookups,results:saved.jobs.map(j=>j.status)});
    }catch(e){finish({ok:false,error:e.stack});}
  });
});
require(path.join(base,'main.cjs'));
