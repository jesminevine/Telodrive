const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('__TELODRIVE_DESKTOP__', {
  isDesktop: true,
  platform: process.platform,
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file && typeof file.path === 'string' ? file.path : '';
    }
  },
  directUploadChunk: (opts) => ipcRenderer.invoke('telodrive:direct-upload-chunk', opts),
  cancelDirectUpload: (taskId) => ipcRenderer.invoke('telodrive:cancel-direct-upload', taskId),
  onDirectUploadProgress: (callback) => {
    const handler = (_event, payload) => {
      if (typeof callback === 'function') callback(payload);
    };
    ipcRenderer.on('telodrive:direct-upload-progress', handler);
    return () => ipcRenderer.removeListener('telodrive:direct-upload-progress', handler);
  },
  getPersistedSession: () => ipcRenderer.sendSync('telodrive:get-session-sync'),
  savePersistedSession: (patch) => ipcRenderer.invoke('telodrive:save-session', patch),
  installUpdate: (url) => ipcRenderer.invoke('telodrive:install-update', url),
  getDesktopSettings: () => ipcRenderer.invoke('telodrive:get-desktop-settings'),
  saveDesktopSettings: (patch) => ipcRenderer.invoke('telodrive:save-desktop-settings', patch),
  mountDrive: (opts) => ipcRenderer.invoke('telodrive:mount-drive', opts),
  unmountDrive: (letter) => ipcRenderer.invoke('telodrive:unmount-drive', letter),
  getMountStatus: (letter) => ipcRenderer.invoke('telodrive:get-mount-status', letter),
  openDriveInExplorer: (letter) => ipcRenderer.invoke('telodrive:open-drive', letter),
  getDriveQueue: () => ipcRenderer.invoke('telodrive:get-drive-queue'),
  pauseDriveTransfers: (paused) => ipcRenderer.invoke('telodrive:pause-drive-transfers', paused),
  cancelDriveTransfer: (payload) => ipcRenderer.invoke('telodrive:cancel-drive-transfer', payload),
  clearDriveQueue: () => ipcRenderer.invoke('telodrive:clear-drive-queue'),
});
