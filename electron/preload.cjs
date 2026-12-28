const { contextBridge, ipcRenderer } = require('electron')

const version = process.argv.find((a) => a.startsWith('--studio-version='))?.split('=')[1] ?? ''

contextBridge.exposeInMainWorld('studioDesktop', {
  version,
  savePdf: (name) => ipcRenderer.invoke('pdf:save', String(name)),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  openDownloadPage: () => ipcRenderer.invoke('update:page'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openWindow: (path, pinned) => ipcRenderer.invoke('window:open', String(path), Boolean(pinned)),
  setPinned: (on) => ipcRenderer.invoke('window:pin', Boolean(on)),
  isPinned: () => ipcRenderer.invoke('window:pinned'),
  onUpdate: (listener) => {
    const handler = (_event, state) => listener(state)
    ipcRenderer.on('update:state', handler)
    void ipcRenderer.invoke('update:state').then(listener)
    return () => ipcRenderer.off('update:state', handler)
  },
})
