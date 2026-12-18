const {spawnSync}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const requested=process.argv.slice(2),apps=requested.length?requested:['sbs','mbc','odk','ebs'];
for(const app of apps){
 if(!['sbs','mbc','odk','ebs'].includes(app)){console.error('Usage: node scripts/test.cjs [sbs|mbc|odk|ebs]');process.exit(2);}
 const cwd=path.resolve(__dirname,'../tools/'+app+'-vod-downloader');
 const script=JSON.parse(fs.readFileSync(path.join(cwd,'package.json'),'utf8')).scripts.test;
 const args=script.replace(/^node\s+/,'').trim().split(/\s+/);
 console.log('\n=== '+app.toUpperCase()+' ===');
 const result=spawnSync(process.execPath,args,{cwd,stdio:'inherit',windowsHide:true});
 if(result.error){console.error(result.error.message);process.exit(1);}if(result.status!==0)process.exit(result.status||1);
}
