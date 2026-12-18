// Serialize requests to the same official provider while keeping each caller's cancellation independent.
const official=require('./official.cjs');
function waitFor(task,signal){
 if(signal?.aborted)return Promise.reject(signal.reason||Error('사용자 중단'));
 return new Promise((resolve,reject)=>{
  const abort=()=>{signal.removeEventListener('abort',abort);reject(signal.reason||Error('사용자 중단'));};
  signal?.addEventListener('abort',abort,{once:true});
  task.catch(()=>{}).then(()=>{signal?.removeEventListener('abort',abort);resolve();});
 });
}
function createTitleCoordinator(cache,fetchOfficial,save=()=>{}){
 const tasks=new Map();
 return async function fillTitles(program,rows,signal,onProgress=()=>{}){
  const key=official.providerFor(program)?.key;
  while(key&&tasks.has(key))await waitFor(tasks.get(key),signal);
  signal?.throwIfAborted();
  const task=official.enrichTitles(program,rows,cache,fetchOfficial,onProgress,signal);if(key)tasks.set(key,task);
  try{const result=await task;save();return result;}finally{if(key&&tasks.get(key)===task)tasks.delete(key);}
 };
}
module.exports={createTitleCoordinator};
