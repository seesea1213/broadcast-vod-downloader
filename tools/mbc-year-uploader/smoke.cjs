const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const temp=fs.mkdtempSync(path.join(app.getPath('temp'),'mbc-uploader-ui-'));
app.setPath('userData',temp);
const finish=data=>{fs.writeFileSync(path.join(__dirname,'out','smoke.json'),JSON.stringify(data));app.exit(data.ok?0:1);};
setTimeout(()=>finish({ok:false,error:'timeout'}),45000);
app.on('browser-window-created',(_,win)=>{
  win.hide();
  const web=win.webContents;
  const run=code=>web.executeJavaScript(code);
  const wait=async p=>{for(let n=0;n<64;n++){if(await run(p))return;await new Promise(r=>setTimeout(r,250));}
    throw Error('Timed out '+p+' / '+await run('document.getElementById("notice").textContent'));};
  web.on('did-finish-load',async()=>{
    try{
      await wait("document.getElementById('image').naturalWidth>0");
      const initial=await run("document.getElementById('title').value");
      assert.match(initial,/^MBC .+ \d{4}년 모음$/);
      await run("$('loadBoards').click()");
      await wait("$('board').options.length>1");
      const data=await run("({image:$('image').naturalWidth,body:$('body').value.length,menus:$('board').options.length-1,overflow:document.body.scrollWidth>innerWidth+1,files:$('total').textContent})");
      assert.ok(data.body>0&&!data.overflow);
      if(process.argv.includes("--capture"))fs.writeFileSync(path.join(__dirname,'out','preview.png'),(await web.capturePage()).resize({width:980}).toPNG());
      const check=await run("(async()=>{$('title').value='테스트 수정';changed();await save();await refresh(true);$('preview').click();return [$('previewTitle').textContent,$('previewImg').src===$('image').src,$('previewText').textContent===$('body').value,$('publish').disabled]})()");
      assert.deepEqual(check,['테스트 수정',true,true,true]);
      const archived=await run(`(()=>{
        $('previewBox').close();
        item.registration={state:'done',postId:'7',backup:'retry',attachments:[{path:'demo.mp4',size:15000}]};
        item.files=[];counts();controls();
        const retry=!$('check').hidden && $('publish').disabled;
        item.registration.backup='done';controls();$('openFiles').click();
        return [retry,$('check').hidden,$('state').textContent.includes('원본 삭제 완료'),$('fileRows').textContent.includes('demo.mp4')];
      })()`);
      assert.deepEqual(archived,[true,true,true,true]);
      finish({ok:true,initial,...data,archived});
    }catch(e){finish({ok:false,error:e.message});}
  });
});
require(process.argv.includes('--packaged')?'./out/MBC_Year_Uploader_v0_1_1/resources/app/main.cjs':'./main.cjs');
