const { contextBridge, ipcRenderer } = require('electron');

const argument = process.argv.find(value => value.startsWith('--dispatch-profile='));
let name = decodeURIComponent(argument?.slice('--dispatch-profile='.length) ?? '');
const listeners = new Set();
ipcRenderer.on('profile-name', (_event, next) => { name = next; for (const listener of listeners) listener(); });

contextBridge.exposeInMainWorld('dispatchShell', {
  profileName: () => name,
  onProfileName: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  showProfiles: () => ipcRenderer.send('show-profiles'),
  attention: status => ipcRenderer.send('attention', status),
});
