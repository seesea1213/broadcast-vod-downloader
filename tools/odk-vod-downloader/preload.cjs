const {contextBridge,ipcRenderer}=require('electron');
const methods=['state','navigate','back','forward','home','reload','list','cancelList','folder','programFolder','ffmpeg','start','stop','stopProgram','pauseProgram','clear','openFolder','refreshLink'];
const api=Object.fromEntries(methods.map(name=>[name,(...args)=>ipcRenderer.invoke('odk:'+name,...args)]));
api.onState=callback=>ipcRenderer.on('odk:state',(_,state)=>callback(state));contextBridge.exposeInMainWorld('odk',api);
