const {contextBridge,ipcRenderer}=require('electron');
const methods=['state','navigate','extensions','extensionFolder','home','list','cancelList','folder','jisike','doc','start','stop','stopProgram','pauseProgram','holdYear','resume','programFolder','options','clear','openFolder','check','visit'];
const api=Object.fromEntries(methods.map(name=>[name,(...args)=>ipcRenderer.invoke('ebs:'+name,...args)]));
api.onState=callback=>ipcRenderer.on('ebs:state',(_,state)=>callback(state));contextBridge.exposeInMainWorld('ebs',api);
