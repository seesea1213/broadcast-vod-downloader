const {contextBridge,ipcRenderer}=require('electron');
const api=Object.fromEntries(['groups','meta','cover','boards','save','publish','reconcile'].map(id=>[id,data=>ipcRenderer.invoke(id,data)]));
api.onProgress=fn=>ipcRenderer.on('progress',(_,message)=>fn(message));
contextBridge.exposeInMainWorld('ebs',api);
