const {contextBridge, ipcRenderer} = require('electron');
const methods = ['state','navigate','extensions','extensionFolder','list','cancelList','folder','programFolder','ffmpeg','start','options','retrySkipped','resume','stop','stopProgram','pauseProgram','holdYear','clear','openFolder','refreshLink'];
const api = Object.fromEntries(methods.map(name => [name, (...args) => ipcRenderer.invoke('sbs:' + name, ...args)]));
api.onState = callback => ipcRenderer.on('sbs:state', (_, state) => callback(state));
contextBridge.exposeInMainWorld('sbs', api);
