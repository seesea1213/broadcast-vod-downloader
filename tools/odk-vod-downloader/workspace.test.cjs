const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {prepareWorkspace,cleanupWorkspace,paths,ensureMP4}=require('./workspace.cjs');
test('workspace isolates fragments, imports a native checkpoint pair, preserves unknown files, and never imports FFmpeg-only partials',async()=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'odk-workspace-'));let a,b;
 try{
  await fs.writeFile(path.join(folder,'.odk-42.mp4.part'),'native');await fs.writeFile(path.join(folder,'.odk-42.mp4.ytdl'),JSON.stringify({downloader:{current_fragment:{index:3}}}));
  await fs.writeFile(path.join(folder,'.odk-43.mp4.part'),'ffmpeg');
  a=await prepareWorkspace(folder,'42');b=await prepareWorkspace(folder,'43');
  assert.equal(await fs.readFile(a.working+'.part','utf8'),'native');assert.equal(await fs.readFile(path.join(folder,'.odk-43.mp4.part'),'utf8'),'ffmpeg');
  await assert.rejects(fs.stat(b.working+'.part'),{code:'ENOENT'});
  await fs.writeFile(path.join(a.directory,'keep.txt'),'keep');await cleanupWorkspace(folder,'42');assert.equal(await fs.readFile(path.join(a.directory,'keep.txt'),'utf8'),'keep');
  await assert.rejects(fs.stat(a.working+'.part'),{code:'ENOENT'});assert.throws(()=>paths(folder,'../42'));
 }finally{
  if(a){await fs.unlink(path.join(a.directory,'keep.txt')).catch(()=>{});await cleanupWorkspace(folder,'42').catch(()=>{});}
  if(b)await cleanupWorkspace(folder,'43').catch(()=>{});
  for(const name of ['.odk-42.mp4.part','.odk-42.mp4.ytdl','.odk-43.mp4.part'])await fs.unlink(path.join(folder,name)).catch(()=>{});
  await fs.rmdir(folder);
 }
});
test('an interrupted pre-remux HLS file is converted before it can be named as a finished MP4',async()=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'odk-remux-')),file=path.join(folder,'.odk-42.mp4');let calls=0;
 try{
  await fs.writeFile(file,Buffer.from('raw HLS bytes'));
  await ensureMP4(file,'ffmpeg',{},new AbortController().signal,async(exe,args)=>{calls++;assert.ok(args.includes('copy'));await fs.writeFile(args.at(-1),Buffer.from([0,0,0,24,102,116,121,112,105,115,111,109]));});
  assert.equal(calls,1);await ensureMP4(file,'ffmpeg',{},new AbortController().signal,()=>{throw Error('second conversion');});
 }finally{await fs.unlink(file).catch(()=>{});await fs.rmdir(folder);}
});
