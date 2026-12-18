const fs=require('node:fs'),path=require('node:path');
async function cleanupEpisodeTemps(folder,id){
 if(!/^\d+$/.test(String(id)))throw Error('잘못된 회차 ID');
 const match=new RegExp('^\\.odk-'+id+'\\.(?:mp4|ts|m4a|webm)(?:\\.part(?:-Frag\\d+(?:\\.part)?)?|\\.ytdl(?:\\.tmp)?)$','i');
 let removed=0,failed=0;
 const dir=await fs.promises.opendir(folder);
 for await(const entry of dir){if(!entry.isFile()||!match.test(entry.name))continue;
  try{await fs.promises.unlink(path.join(folder,entry.name));removed++;}catch{failed++;}
 }
 return {removed,failed};
}
module.exports={cleanupEpisodeTemps};
