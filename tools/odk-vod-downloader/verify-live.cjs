// Hidden test windows, isolated from the user's running downloaders.
const {app,BrowserWindow,WebContentsView,ipcMain}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),core=require('./core.cjs'),official=require('./official.cjs');
const file=path.resolve(__dirname,'../../exports/odk-live-check.json');
const report={started:new Date().toISOString(),checks:[],complete:false};
app.setName('ODK isolated test');
app.whenReady().then(async()=>{
 let win,view;
 try{
  win=new BrowserWindow({show:false,width:1600,height:1000,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  view=new WebContentsView({webPreferences:{partition:'odk-test',contextIsolation:true,nodeIntegration:false,sandbox:true}});win.contentView.addChildView(view);view.setBounds({x:0,y:62,width:1030,height:850});
  const get=async(url)=>{const r=await view.webContents.session.fetch(url,{headers:core.apiHeaders(),credentials:'omit',signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error('API '+r.status);return r.json();};
  const url='https://www.ondemandkorea.com/player/vod/living-in-nature?contentId=3533151';
  const programme=await core.discover(url,get);const rows=await core.listAll(programme,get);assert.ok(rows.length>500);assert.ok(rows.some(e=>e.id==='3533151'));
  report.checks.push({programme:programme.title,episodes:rows.length,last:rows.at(-1).number});
  const cache=JSON.parse(fs.readFileSync(path.join(__dirname,'official-titles.json'),'utf8'));
  const titles=official.applyTitles(programme,rows,cache['mbn-natural'].records,'MBN');
  assert.equal(rows.find(e=>e.id==='3533151').title,'739회 무소의 뿔처럼 자연인 윤흥기');
  report.checks.push({MBNTitles:titles,after300Fallback:rows.filter(e=>e.number>300 && !e.hasEpisodeTitle && e.titleSource==='프로그램명').map(e=>e.number)});
  const tailProgramme={id:'tail',slug:'a-story-about-the-day-3',title:'꼬리에 꼬리를 무는 그날 이야기'};
  const tailData=core.result(await get(core.API+'/program/a-story-about-the-day-3/episodes/?kind=series%2Cadditional&page=1&page_size=50'));
  const tailRows=tailData.results.map(raw=>core.episode(raw,tailProgramme));const tailTitles=official.applyTitles(tailProgramme,tailRows,cache['sbs-tail'].records,'SBS');
  assert.equal(tailRows.find(e=>e.number===251).title,'251회 1970 남영호 - 56년 간의 SOS');report.checks.push({SBSTitles:tailTitles});
  const video=await core.freshVideo('3533151',get);assert.equal(new URL(video.url).hostname,'hls-mh.ondemandkorea.com');assert.ok(!video.url.includes('ads.'));
  const m=await view.webContents.session.fetch(video.url,{signal:AbortSignal.timeout(20000)});assert.equal(m.status,200);assert.ok((await m.text()).startsWith('#EXTM3U'));
  report.checks.push({contentOnly:true,quality:video.quality,manifestHTTP:m.status});
  const selected=rows.slice(0,2);const state={url,program:programme,episodes:selected,jobs:selected.map((e,i)=>({...e,programId:String(i+1),programTitle:e.programTitle,status:'다운로드',folder:'F:/ODK',detail:'테스트'})),message:'테스트',settings:{folder:'F:/ODK',concurrent:8,parallelPrograms:2,programFolders:{}},active:true,runningCount:2,connected:true};
  const calls=[];
  for(const name of ['state','navigate','back','forward','home','reload','list','cancelList','folder','programFolder','ffmpeg','start','stop','stopProgram','pauseProgram','clear','openFolder','refreshLink'])ipcMain.handle('odk:'+name,(_, ...args)=>{calls.push({name,args});return name==='state'?state:undefined;});
  await win.loadFile('index.html');
  await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{let n=0;const timer=setInterval(()=>{if(document.querySelectorAll('.episode').length===2){clearInterval(timer);resolve();}else if(++n>100){clearInterval(timer);reject(Error('UI not loaded'));}},30);})`);
  const rendered=await win.webContents.executeJavaScript(`({rows:document.querySelectorAll('.episode').length,stopButtons:document.querySelectorAll('.job-actions button').length,folder:document.getElementById('programFolderPath').textContent})`);
  assert.equal(rendered.rows,2);assert.equal(rendered.stopButtons,4);
  await win.webContents.executeJavaScript(`document.querySelector('.episode input').click();document.getElementById('start').click();document.querySelector('.job-actions button').click();`);
  await new Promise(r=>setTimeout(r,150));
  assert.deepEqual(calls.find(c=>c.name==='start').args[0],[selected[0].id]);assert.equal(calls.find(c=>c.name==='pauseProgram').args[0],'1');
  await win.webContents.executeJavaScript(`document.getElementById('invert').click();document.getElementById('start').click();`);await new Promise(r=>setTimeout(r,150));
  assert.deepEqual(calls.filter(c=>c.name==='start')[1].args[0],[selected[1].id]);
  report.checks.push({renderer:'PASS',onlyCheckedEpisodePassed:true,invertSelectionPassed:true,perProgrammePausePassed:true});
  const loaded=await Promise.race([view.webContents.loadURL(url).then(()=>true),new Promise(r=>setTimeout(()=>r(false),25000))]);
  report.checks.push({embeddedBrowser:loaded?'LOADED':'TIMEOUT',url:view.webContents.getURL()});
 }catch(e){report.error=e.stack;process.exitCode=1;}
 finally{report.complete=true;fs.writeFileSync(file,JSON.stringify(report,null,2));if(view && !view.webContents.isDestroyed())view.webContents.close();win?.destroy();app.exit(process.exitCode||0);}
});
