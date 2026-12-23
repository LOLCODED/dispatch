const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('panelState', ipcRenderer.sendSync('panel-state'));
contextBridge.exposeInMainWorld('dispatchPanel', { send: async data => {
  const { problem, value } = await ipcRenderer.invoke('panel', data);
  if (problem) throw new Error(problem);
  return value;
} });
window.addEventListener('mousedown', event => { if (event.target === document.body || event.target === document.documentElement) ipcRenderer.invoke('panel', { action: 'close' }); });
