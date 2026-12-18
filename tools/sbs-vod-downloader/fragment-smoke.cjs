// Short local fixture transfer using the actual bundled binaries. No broadcast is downloaded.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{spawn}=require('node:child_process'),assert=require('node:assert/strict');
const core=require('./core.cjs'),{runProcess}=require('./process-runner.cjs');
const root=path.join(process.env.SBS_TEST_DIR||path.resolve(__dirname,'../../exports'),'sbs-fragment-check-'+Date.now()),ff=path.join(__dirname,'bin/ffmpeg.exe'),yt=path.join(__dirname,'bin/yt-dlp.exe');
async function command(exe,args){return new Promise((resolve,reject)=>{const p=spawn(exe,args,{windowsHide:true});let text='';p.stdout.on('data',c=>text=(text+c).slice(-12000));p.stderr.on('data',c=>text=(text+c).slice(-12000));p.once('error',reject);p.once('close',code=>code?reject(Error(text)):resolve(text));});}
(async()=>{
 fs.mkdirSync(root,{recursive:true});
 await command(ff,['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc=size=128x72:rate=5','-t','24','-pix_fmt','yuv420p','-c:v','libx264','-g','5','-sc_threshold','0','-f','hls','-hls_time','1','-hls_list_size','0','-hls_segment_filename',path.join(root,'seg%02d.ts'),path.join(root,'fixture.m3u8')]);
 let active=0,peak=0,peakFiles=0,phase=0;
 const resumedRequests=[];
 const server=http.createServer(async(req,res)=>{
  const name=path.basename(new URL(req.url,'http://localhost').pathname),file=path.join(root,name);
  if(name.endsWith('.ts')){active++;peak=Math.max(peak,active);if(phase===2)resumedRequests.push(Number(name.slice(3,5)));
   if(phase===1&&name==='missing.ts')await new Promise(r=>setTimeout(r,1200));
   else if(!phase&&name==='seg00.ts')await new Promise(r=>setTimeout(r,2000));else await new Promise(r=>setTimeout(r,80));res.once('close',()=>active--);}
  if(name==='broken.m3u8'){res.setHeader('Content-Type','application/vnd.apple.mpegurl');res.end(fs.readFileSync(path.join(root,'fixture.m3u8'),'utf8').replace('seg20.ts','missing.ts'));return;}
  if(!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',name.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t');res.setHeader('Content-Length',fs.statSync(file).size);fs.createReadStream(file).pipe(res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const report={root,checks:[]},seen=new Set(),timer=setInterval(()=>{const files=fs.readdirSync(root);peakFiles=Math.max(peakFiles,files.filter(x=>/-Frag\d+(?:\.part)?$/.test(x)).length);for(const file of files)if(file.startsWith('.sbs-'))seen.add(file);},10);
 try{
  const template=path.join(root,'.sbs-123.%(ext)s'),job={};
  await runProcess(yt,core.downloadArgs(`http://127.0.0.1:${server.address().port}/fixture.m3u8`,template,ff),job,AbortSignal.timeout(45000),()=>console.log(job.detail));
  const output=path.join(root,'.sbs-123.mp4');assert.ok(fs.statSync(output).size>0);assert.ok(peak>=4,'Expected concurrent segment requests');assert.ok(peakFiles<=32,'Fragment lookahead exceeded its bounded window');
  const probe=await command(ff,['-hide_banner','-i',output,'-f','null','-']);assert.match(probe,/Input #0, mov,mp4/);assert.match(probe,/Duration: 00:00:24/);
  report.checks.push({parallelDownload:'PASS',seconds:24,peakRequests:peak,peakFragmentFiles:peakFiles,mp4Container:'PASS'});
  phase=1;const signal=AbortSignal.timeout(45000),badJob={},badArgs=core.downloadArgs(`http://127.0.0.1:${server.address().port}/broken.m3u8`,path.join(root,'.sbs-456.%(ext)s'),ff);
  badArgs[badArgs.indexOf('--retries')+1]='1';badArgs[badArgs.indexOf('--fragment-retries')+1]='1';badArgs[badArgs.indexOf('--retry-sleep')+1]='fragment:0';
  let failure;try{await runProcess(yt,badArgs,badJob,signal,()=>console.log(badJob.detail));}catch(e){failure=e;}
  assert.ok(failure,'Missing segment must fail instead of completing a truncated programme');assert.ok(!signal.aborted,'A test timeout is not proof of a missing segment failure');report.checks.push({missingSegmentFails:'PASS',error:failure.message});
  const partial=path.join(root,'.sbs-456.mp4.part'),checkpoint=JSON.parse(fs.readFileSync(path.join(root,'.sbs-456.mp4.ytdl'),'utf8')).downloader;
  assert.ok(checkpoint.current_fragment.index>0);assert.ok(Number.isSafeInteger(checkpoint.sbs_committed_bytes));
  phase=2;fs.appendFileSync(partial,Buffer.from('uncommitted-tail'));
  await runProcess(yt,core.downloadArgs(`http://127.0.0.1:${server.address().port}/fixture.m3u8`,path.join(root,'.sbs-456.%(ext)s'),ff),{},AbortSignal.timeout(45000));
  assert.ok(resumedRequests.every(n=>n>=checkpoint.current_fragment.index),'Repeated a committed segment');
  const resumed=await command(ff,['-hide_banner','-i',path.join(root,'.sbs-456.mp4'),'-f','null','-']);assert.match(resumed,/Duration: 00:00:24/);
  const hashes=async file=>(await command(ff,['-v','error','-i',file,'-map','0:v:0','-f','framemd5','-'])).split(/\r?\n/).filter(line=>/^\d+,/.test(line)).map(line=>line.split(',').at(-1).trim());
  const reference=await hashes(output),recovered=await hashes(path.join(root,'.sbs-456.mp4'));assert.equal(reference.length,120);assert.deepEqual(recovered,reference);
  report.checks.push({resumeAfterFailure:'PASS',committedFragments:checkpoint.current_fragment.index,uncommittedTailRecovery:'PASS',durationSeconds:24,decodedFrameHashesMatch:'PASS'});
 }finally{clearInterval(timer);server.closeAllConnections();await new Promise(r=>server.close(r));fs.writeFileSync(path.resolve(__dirname,'../../exports/sbs-fragment-check.json'),JSON.stringify(report,null,2));}
 console.log(JSON.stringify(report));
})().catch(e=>{console.error(e);process.exitCode=1;});
