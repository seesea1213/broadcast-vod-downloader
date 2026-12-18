// Synthetic, local-only end-to-end check with the shipped downloader/remuxer.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {MediaRelay}=require('./media-relay.cjs'),core=require('./core.cjs');
const workspace=path.resolve(__dirname,'../..'),folder=path.join(workspace,'exports/mbc-relay-check'),bin=path.join(workspace,'tools/sbs-vod-downloader/bin');
function run(exe,args){return new Promise((resolve,reject)=>{const p=spawn(exe,args,{windowsHide:true});let out='';for(const s of [p.stdout,p.stderr])s.on('data',b=>out+=b.toString());p.once('error',reject);p.once('close',code=>code?reject(Error(out)):resolve(out));});}
(async()=>{
 fs.mkdirSync(folder,{recursive:true});
 await run(path.join(bin,'ffmpeg.exe'),['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc=size=128x72:rate=10','-t','3','-c:v','libx264','-pix_fmt','yuv420p','-g','10','-sc_threshold','0','-hls_time','1','-hls_list_size','0','-hls_segment_filename',path.join(folder,'segment%02d.ts'),path.join(folder,'fixture.m3u8')]);
 const browserCalls=[];
 const bridge={requestMedia:async(url,headers)=>{
  browserCalls.push(url);const u=new URL(url);assert.equal(u.hostname,'fixture-cdn.example.com');
  const file=path.basename(u.pathname),body=fs.readFileSync(path.join(folder,file)),[,a,b]=headers.Range.match(/bytes=(\d+)-(\d*)/),start=+a,end=Math.min(+b,body.length-1);
  if(start>=body.length)return {status:416,base64:'',url};
  return {status:206,base64:body.subarray(start,end+1).toString('base64'),contentType:file.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t',contentRange:`bytes ${start}-${end}/${body.length}`,url};
 }};
 const relay=new MediaRelay(bridge),url=await relay.start('https://fixture-cdn.example.com/fixture.m3u8');
 try{
  const args=core.downloadArgs(url,path.join(folder,'result.%(ext)s'),path.join(bin,'ffmpeg.exe'),8);
  await run(path.join(bin,'yt-dlp.exe'),['--force-overwrites',...args]);
  const output=path.join(folder,'result.mp4');assert.ok(fs.statSync(output).size>1000);
  const info=await run(path.join(bin,'ffmpeg.exe'),['-hide_banner','-i',output,'-f','null','-']);assert.match(info,/00:00:03/);
  assert.ok(browserCalls.some(u=>u.endsWith('fixture.m3u8')));assert.equal(new Set(browserCalls.filter(u=>u.endsWith('.ts'))).size,3);
  const report={result:'PASS',fixtureSeconds:3,download:'native HLS through browser relay',outputBytes:fs.statSync(output).size,segmentCount:3};
  fs.writeFileSync(path.join(folder,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 }finally{relay.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
