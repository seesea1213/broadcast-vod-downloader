const {contextBridge, ipcRenderer} = require('electron');
const methods = ['state','navigate','extensions','extensionFolder','list','cancelList','folder','programFolder','start','parallel','qualityMode','stopProgram','pauseProgram','holdYear','resume','clear','openFolder'];
const api = Object.fromEntries(methods.map(name => [name, (...args) => ipcRenderer.invoke('mbc:' + name, ...args)]));
api.onState = callback => ipcRenderer.on('mbc:state', (_, state) => callback(state));
contextBridge.exposeInMainWorld('mbc', api);
