// Test only with the isolated downloader test fixture. Never invoke publishing.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'../../exports/sbs-year-smoke.json'),'utf8'));
assert.ok(fixture.ok&&path.basename(fixture.tmp).startsWith('sbs-year-smoke-'));
const tmp=fs.mkdtempSync(path.join(app.getPath('temp'),'sbs-uploader-ui-'));
app.setPath('userData',tmp);
process.env.APPDATA=path.join(tmp,'roaming');process.env.LOCALAPPDATA=path.join(tmp,'local');
const root=path.join(process.env.APPDATA,'SBS 무료 회차 다운로더');
fs.mkdirSync(root,{recursive:true});
fs.copyFileSync(path.join(fixture.tmp,'annual-v1.json'),path.join(root,'annual-v1.json'));
const finish=value=>{fs.writeFileSync(path.join(__dirname,'out','smoke.json'),JSON.stringify(value));app.exit(value.ok?0:1);};
setTimeout(()=>finish({ok:false,error:'timeout'}),55000);
app.on('browser-window-created',(_,win)=>{
  win.hide();
  const run=code=>win.webContents.executeJavaScript(code);
  win.webContents.on('did-finish-load',async()=>{
    try{
      const wait=async p=>{for(let n=0;n<110;n++){if(await run(p))return;await new Promise(r=>setTimeout(r,250));}throw Error(p+' '+await run("$('notice').textContent"));};
      await wait("$('image').naturalWidth>0");
      await run("$('groups').children[1].click()");
      await wait("item.year==='2011'&&meta!==null");
      const d=await run("({title:$('title').value,files:item.files.length,body:$('body').value.length,image:$('image').naturalWidth,pending:groups.at(-1).pending,overflow:document.body.scrollWidth>innerWidth+1})");
      assert.equal(d.title,'SBS 런닝맨 2011년 모음');assert.equal(d.files,2);assert.equal(d.pending,1);assert.ok(d.image&&d.body&&!d.overflow);
      await run("(async()=>{$('title').value='테스트';changed();await save();$('preview').click()})()");
      assert.equal(await run("$('previewTitle').textContent"),'테스트');
      finish({ok:true,...d});
    }catch(e){finish({ok:false,error:e.message});}
  });
});
require('./out/SBS_Year_Uploader_v0_1_1/resources/app/main.cjs');
