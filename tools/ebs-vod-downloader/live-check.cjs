const {app,session}=require('electron'),fs=require('node:fs'),path=require('node:path');
const api=require('./api.cjs'),catalog=require('./catalog.json');
const result=[];
app.whenReady().then(async()=>{
 const s=session.fromPartition('ebs-public-check'),fetch=(url,o)=>s.fetch(url,o);
 for(const i of [0,2,24,25,29,31,26]){
  const p=catalog[i];
  try{
   const l=await api.list(p,fetch,{signal:AbortSignal.timeout(55000)});
   const ep=l.rows[0];
   let msg;
   try{msg=api.parseVideo(await api.request(fetch,ep.page),ep).quality;}catch(e){msg=e.message;}
   result.push([p.title,l.rows.length,l.total,l.missing,ep.title,ep.date,msg]);
  }catch(e){result.push([p.title,e.message]);}
  fs.writeFileSync(path.resolve(__dirname,'../../.tmp/ebs-live.json'),JSON.stringify(result,null,2));
 }
 app.quit();
}).catch(()=>app.exit(1));
