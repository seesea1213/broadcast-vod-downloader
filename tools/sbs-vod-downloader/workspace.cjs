const fs=require('node:fs/promises'),path=require('node:path');
// Inspect only the small atomic sidecar and file metadata, never scan a video.
async function checkpointIndex(workspace){
 const state=workspace.working+'.ytdl',partial=workspace.working+'.part';
 try{
  const st=await fs.lstat(state);
  if(!st.isFile()||st.size>1024*1024)return 0;
  const progress=JSON.parse(await fs.readFile(state,'utf8')).downloader;
  const index=progress?.current_fragment?.index,bytes=progress?.sbs_committed_bytes;
  if(!Number.isSafeInteger(index)||index<=0||!Number.isSafeInteger(bytes)||bytes<=0)return 0;
  const data=await fs.lstat(partial);
  return data.isFile()&&data.size>=bytes?index:0;
 }catch(e){if(e.code==='ENOENT'||e instanceof SyntaxError)return 0;throw e;}
}
function paths(folder,id){
 if(!/^\d+$/.test(String(id)))throw Error('잘못된 회차 ID');
 const parent=path.resolve(folder,'.sbs-work'),directory=path.resolve(parent,String(id));
 if(path.dirname(directory)!==parent)throw Error('잘못된 작업 경로');
 return {parent,directory,working:path.join(directory,`.sbs-${id}.mp4`),template:path.join(directory,`.sbs-${id}.%(ext)s`)};
}
async function directoryOnly(folder){await fs.mkdir(folder,{recursive:true});const st=await fs.lstat(folder);if(!st.isDirectory()||st.isSymbolicLink())throw Error('작업 폴더가 일반 디렉토리가 아닙니다.');}
async function exists(file){try{return (await fs.lstat(file)).isFile();}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function prepareWorkspace(folder,id){
 const result=paths(folder,id);await directoryOnly(result.parent);await directoryOnly(result.directory);
 const base=`.sbs-${id}.mp4`,oldPart=path.join(folder,base+'.part'),oldState=path.join(folder,base+'.ytdl');
 const newPart=result.working+'.part',newState=result.working+'.ytdl';
 // Import only an identifiable native-download pair. A v0.3.2 FFmpeg partial
 // has no native checkpoint and must never be appended to a fragment download.
 if(!await exists(newState)&&await exists(oldState)){
  let valid=false;try{const n=JSON.parse(await fs.readFile(oldState,'utf8')).downloader.current_fragment.index;valid=Number.isSafeInteger(n)&&n>=0;}catch{}
  if(valid){
   if(!await exists(newPart)&&await exists(oldPart))await fs.rename(oldPart,newPart);
   if(await exists(newPart))await fs.rename(oldState,newState);
  }
 }
 return result;
}
async function cleanupWorkspace(folder,id){
 const result=paths(folder,id);const st=await fs.lstat(result.directory);
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('잘못된 작업 폴더');
 const managed=new RegExp('^\\.sbs-'+id+'(?:\\.(?:temp|ready))?\\.(?:mp4|ts|m4a|webm)(?:\\.part(?:-Frag\\d+(?:\\.part)?)?|\\.ytdl(?:\\.tmp)?)?$','i');
 for await(const entry of await fs.opendir(result.directory))if(entry.isFile()&&managed.test(entry.name))await fs.unlink(path.join(result.directory,entry.name));
 for(const dir of [result.directory,result.parent])try{await fs.rmdir(dir);}catch(e){if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code))throw e;}
}
async function isMP4(file){const handle=await fs.open(file,'r');try{const header=Buffer.alloc(12);const {bytesRead}=await handle.read(header,0,12,0);return bytesRead===12&&header.toString('ascii',4,8)==='ftyp';}finally{await handle.close();}}
async function ensureMP4(file,ffmpeg,job,signal,run){
 if(await isMP4(file))return;
 const converted=file.replace(/\.mp4$/i,'.ready.mp4');
 if(converted===file)throw Error('잘못된 작업 영상 확장자');
 // Recover a native HLS file left between downloading and MP4 remuxing.
 await run(ffmpeg,['-nostdin','-hide_banner','-loglevel','warning','-y','-i',file,'-map','0','-c','copy','-movflags','+faststart',converted],job,signal);
 if(signal.aborted)throw Error('사용자 중단');
 if(!await isMP4(converted))throw Error('MP4 컨테이너 생성 실패');
 await fs.rename(converted,file);
}
module.exports={prepareWorkspace,cleanupWorkspace,paths,ensureMP4,checkpointIndex};
