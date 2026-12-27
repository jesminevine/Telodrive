const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__TELODRIVE_DESKTOP__', {
  isDesktop: true,
  platform: process.platform,
  getPersistedSession: () => ipcRenderer.sendSync('telodrive:get-session-sync'),
  savePersistedSession: (patch) => ipcRenderer.invoke('telodrive:save-session', patch),
  installUpdate: (url) => ipcRenderer.invoke('telodrive:install-update', url),
  getDesktopSettings: () => ipcRenderer.invoke('telodrive:get-desktop-settings'),
  saveDesktopSettings: (patch) => ipcRenderer.invoke('telodrive:save-desktop-settings', patch),
  mountDrive: (opts) => ipcRenderer.invoke('telodrive:mount-drive', opts),
  unmountDrive: (letter) => ipcRenderer.invoke('telodrive:unmount-drive', letter),
  getMountStatus: (letter) => ipcRenderer.invoke('telodrive:get-mount-status', letter),
  openDriveInExplorer: (letter) => ipcRenderer.invoke('telodrive:open-drive', letter),
});
