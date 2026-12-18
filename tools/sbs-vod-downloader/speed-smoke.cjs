// Offline comparison, including one slow segment in each group of 16.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {downloadArgs}=require('./core.cjs'),{runProcess}=require('./process-runner.cjs');
const root=fs.mkdtempSync(path.join(process.env.SBS_TEST_DIR||require('node:os').tmpdir(),'sbs-speed-'));
const ff=path.join(__dirname,'bin/ffmpeg.exe'),yt=path.join(__dirname,'bin/yt-dlp.exe');
const command=(...args)=>execFileSync(ff,['-v','error',...args],{windowsHide:true,cwd:root,encoding:'utf8'});
(async()=>{
  command('-f','lavfi','-i','testsrc=size=128x72:rate=5','-t','64','-pix_fmt','yuv420p','-c:v','libx264','-g','5','-sc_threshold','0','-f','hls','-hls_time','1','-hls_list_size','0','-hls_segment_filename','seg%02d.ts','fixture.m3u8');
  let active=0,peak,first,last,count,peakFiles,reference;
  const server=http.createServer((req,res)=>{
    const file=path.basename(req.url);
    if(file==='fixture.m3u8'){
      res.setHeader('Content-Type','application/vnd.apple.mpegurl');
      return res.end(fs.readFileSync(path.join(root,file)));
    }
    if(!/^seg\d\d\.ts$/.test(file)){res.writeHead(404);return res.end();}
    first??=performance.now();count++;peak=Math.max(peak,++active);
    res.once('finish',()=>{active--;last=performance.now();});
    setTimeout(()=>{
      const data=fs.readFileSync(path.join(root,file));
      res.writeHead(200,{'Content-Type':'video/mp2t','Content-Length':data.length});res.end(data);
    },Number(file.slice(3,5))%16===0?480:90);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{
    for(const [workers,prefetch] of [[8,'legacy'],[8,true],[16,'legacy'],[16,true]]){
      peak=peakFiles=count=0;first=undefined;
      const name='run-'+workers+'-'+String(prefetch);
      const args=downloadArgs('http://127.0.0.1:'+server.address().port+'/fixture.m3u8',path.join(root,name+'.%(ext)s'),ff,workers);
      if(prefetch==='legacy')args.splice(args.indexOf('--buffer-size'),2);
      const timer=setInterval(()=>{peakFiles=Math.max(peakFiles,fs.readdirSync(root).filter(x=>/-Frag\d+(\.part)?$/.test(x)).length);},15);
      try{await runProcess(yt,args,{prefetch},AbortSignal.timeout(90000));}finally{clearInterval(timer);}
      const decoded=command('-i',name+'.mp4','-map','0:v:0','-f','framemd5','-').split(/\r?\n/).filter(l=>/^\d+,/.test(l));
      assert.equal(decoded.length,320);reference??=decoded;assert.deepEqual(decoded,reference);
      assert.equal(count,64);assert.equal(active,0);assert(peak<=workers&&peak>=4);
      assert(peakFiles<=(prefetch==='legacy'?workers+8:Math.min(32,workers*4)));
      console.log(JSON.stringify({workers,prefetch,peak,peakFiles,transferMs:Math.round(last-first),frames:decoded.length}));
    }
  }finally{server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
