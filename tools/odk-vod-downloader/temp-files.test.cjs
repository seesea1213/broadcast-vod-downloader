const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {cleanupEpisodeTemps}=require('./temp-files.cjs');
test('completed episode cleanup removes only its known fragment files; other episodes, completed videos and directories survive',async()=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'odk-cleanup-'));
 const remove=['.odk-123.mp4.part-Frag1','.odk-123.mp4.part-Frag2.part','.odk-123.mp4.ytdl','.odk-123.mp4.part'];
 const keep=['.odk-1234.mp4.part-Frag1','.odk-123.mp4','123회 방송.mp4','unrelated.part-Frag1'];
 const directory=path.join(folder,'.odk-123.mp4.part-Frag3');
 try{
  for(const name of [...remove,...keep])await fs.writeFile(path.join(folder,name),'data');await fs.mkdir(directory);
  const result=await cleanupEpisodeTemps(folder,'123');assert.equal(result.removed,remove.length);assert.equal(result.failed,0);
  for(const name of keep)assert.ok((await fs.stat(path.join(folder,name))).isFile());assert.ok((await fs.stat(directory)).isDirectory());
 }finally{for(const name of [...remove,...keep])await fs.unlink(path.join(folder,name)).catch(()=>{});await fs.rmdir(directory).catch(()=>{});await fs.rmdir(folder);}
});
