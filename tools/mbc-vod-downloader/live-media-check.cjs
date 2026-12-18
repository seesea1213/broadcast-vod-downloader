// Focused integration check of the shipped injected transport in an isolated window.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../exports'),report={version:'0.1.3',checks:[]};
app.whenReady().then(async()=>{
 let win;
 try{
  const c=vm.createContext({URL,chrome:{runtime:{onMessage:{addListener(){}}}}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'opera-extension/background.js'),'utf8'),c);
  win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.webContents.on('console-message',(_event,...args)=>{ const message=typeof args[0]==='object'?args[0].message:args[1]; if(message&&/CORS|blocked|ERR_|Access-Control/i.test(message)) report.checks.push({browserMessage:message.replace(/https?:\/\/[^\s'\"]+/g,'[request URL]')}); });
  await win.loadURL('https://playvod.imbc.com/Templete/VodView?bid=1000836101128100000');
  const documentResult=await win.webContents.executeJavaScript('('+c.readMBCDocument.toString()+')('+JSON.stringify('https://playvod.imbc.com/Templete/VodView?bid=1000836101128100000')+',true)');
  assert.ok(documentResult.data,documentResult.error);report.checks.push({officialEpisodeDOM:'PASS'});
  const request=(url)=>win.webContents.executeJavaScript('('+c.requestMBCResource.toString()+')('+JSON.stringify(url)+',"binary",{"Range":"bytes=0-1023"})');
  const core=require('./core.cjs');
  const fresh=await core.freshVideo({id:'1000836101128100000',itemId:'1577416'},async()=>documentResult.data,async url=>{
   const r=await win.webContents.executeJavaScript('('+c.requestMBCResource.toString()+')('+JSON.stringify(url)+',"json",{})');
   assert.ok(r.data,r.error);return r.data;
  });
  const url=fresh.url;report.checks.push({freshOfficialVideoURL:'PASS',quality:fresh.quality});
  const result=await win.webContents.executeJavaScript('('+c.requestMBCResource.toString()+')('+JSON.stringify(url)+',"binary",{"Range":"bytes=0-4194303"})');
  assert.ok(result.data,result.error);const text=Buffer.from(result.data.base64,'base64').toString('utf8');assert.match(text,/^#EXTM3U/);assert.match(text,/#EXT-X-ENDLIST/);
  const duration=[...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum,m)=>sum+Number(m[1]),0),segments=text.split(/\r?\n/).filter(x=>x.trim()&&!x.startsWith('#'));
  report.checks.push({browserManifest:'PASS',status:result.data.status,durationSeconds:Number(duration.toFixed(2)),segments:segments.length});
  for(const [name,segment]of [['first',segments[0]],['last',segments.at(-1)]]){
   const r=await request(new URL(segment,url).href);assert.ok(r.data,r.error);const bytes=Buffer.from(r.data.base64,'base64');assert.ok(bytes.length);report.checks.push({segment:name,status:r.data.status,bytes:bytes.length,result:'PASS'});
  }
 }catch(e){report.error=e.message;process.exitCode=1;}
 finally{fs.writeFileSync(path.join(root,'mbc-v013-live-check.json'),JSON.stringify(report,null,2));win?.destroy();app.exit(process.exitCode||0);}
});
