// Coalesce bursts before constructing/cloning a full renderer snapshot.
function createStatePublisher(publish,{interval=500,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}={}){
 let timer,last=-Infinity,closed=false;
 function flush(){timer=undefined;if(closed)return;last=now();publish();}
 return {
  notify(){if(closed||timer!==undefined)return;const delay=Math.max(0,interval-(now()-last));if(!delay)flush();else{timer=setTimer(flush,delay);timer?.unref?.();}},
  close(){closed=true;if(timer!==undefined)clearTimer(timer);timer=undefined;}
 };
}
module.exports={createStatePublisher};
