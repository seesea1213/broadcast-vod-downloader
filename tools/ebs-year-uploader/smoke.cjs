'use strict';
// Run in Electron with an isolated profile. No board lookup, transfer, posting or archive.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const annual=require('../ebs-vod-downloader/annual.cjs');
const p=require('../ebs-vod-downloader/catalog.json')[0];
const tmp=fs.mkdtempSync(path.join(app.getPath('temp'),'ebs-uploader-ui-'));
app.setPath('userData',tmp);
process.env.APPDATA=path.join(tmp,'roaming');process.env.LOCALAPPDATA=path.join(tmp,'local');
const folder=path.join(tmp,'videos'),jobs=[],s={folder,programFolders:{},completed:{},names:{}};
const rows=annual.sortRows(['2024.01.01','2023.06.01','2023.02.17','2025.04.01'].map((date,i)=>({date,title:'테스트 '+i,id:String(100+i)})));
annual.enqueue(jobs,rows,p,s,rows.map(r=>r.id));
for(const job of jobs.slice(0,3)){
  fs.mkdirSync(job.folder,{recursive:true});fs.writeFileSync(job.final,'fixture');
  job.status='완료';s.completed[job.id]=job.final;annual.remember(job,s);
}
jobs[3].status='중단';jobs[3].yearHeld=true;
const root=path.join(process.env.APPDATA,'EBS 다큐·기행 다운로더');
fs.mkdirSync(root,{recursive:true});
fs.writeFileSync(path.join(root,'annual-v1.json'),JSON.stringify({...s,jobs:jobs.slice(2)}));
const hash=b=>createHash('sha256').update(b).digest('hex');
const cache=path.join(process.env.LOCALAPPDATA,'EBS Year Uploader','programs',hash(JSON.stringify(p.id)));
fs.mkdirSync(cache,{recursive:true});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const sha=hash(png),file=sha+'.png';
fs.writeFileSync(path.join(cache,file),png);
fs.writeFileSync(path.join(cache,'meta.json'),JSON.stringify({file,sha,width:1,height:1,body:'방송 소개',home:'모의 자료'}));
const fail=e=>{console.error(e);app.exit(1);};
setTimeout(()=>fail(Error('timeout')),25000);
app.on('browser-window-created',(_,win)=>{
  win.hide();
  win.webContents.on('console-message',e=>console.error(e.message));
  const run=code=>win.webContents.executeJavaScript(code);
  win.webContents.on('did-finish-load',async()=>{
    try{
      const wait=async p=>{for(let n=0;n<170;n++){if(await run(p))return;await delay(100);}throw Error(p+' '+await run("JSON.stringify([$('notice').textContent,$('sync').textContent,groups.length,loading])"));};
      await wait("$('image').naturalWidth>0");
      const data=await run("({title:$('title').value,dates:item.files.map(f=>f.date),pending:groups.at(-1).pending,body:$('body').value,overflow:document.body.scrollWidth>innerWidth+1})");
      assert.equal(data.title,'EBS 세계테마기행 2023년 모음');
      assert.deepEqual(data.dates,['2023-02-17','2023-06-01']);assert.equal(data.pending,1);
      assert.equal(data.body,'방송 소개');assert.ok(!data.overflow);
      await run("(async()=>{$('title').value='테스트';changed();await save();$('preview').click()})()");
      assert.equal(await run("$('previewTitle').textContent"),'테스트');
      await run("$('previewBox').close();$('groups').children[2].click()");
      await wait("item.year==='2025'&&!loading");
      assert.equal(await run("$('publish').disabled"),true);
      await run("$('groups').children[0].click()");await wait("item.year==='2023'&&meta");
      assert.equal(await run("$('title').value"),'테스트');
      console.log('PASS: downloader history, date ordering, held episodes, image, preview and saved title');app.exit(0);
    }catch(e){fail(e);}
  });
});
require(path.join(process.env.EBS_SMOKE_SOURCE||__dirname,'main.cjs'));
