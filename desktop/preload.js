// The only bridge between the app's screens and the Mac: a tiny, fixed API.
const { contextBridge, ipcRenderer } = require('electron')

const schemeArg = process.argv.find((a) => a.startsWith('--app-scheme='))

contextBridge.exposeInMainWorld('botInboxDesktop', {
  /** This build's link scheme: 'tellsquad', or 'botinbox' in the last Bot Inbox build (0.5.28). */
  scheme: schemeArg ? schemeArg.slice('--app-scheme='.length) : 'tellsquad',
  openDocument: (authorization, identity, name, bytes) => ipcRenderer.invoke('chat-document:open', authorization, identity, name, bytes),
  secret: {
    get: (key) => ipcRenderer.invoke('secret:get', key),
    set: (key, value) => ipcRenderer.invoke('secret:set', key, value),
    delete: (key) => ipcRenderer.invoke('secret:delete', key),
  },
  /** The number on the Dock icon; 0 clears it. */
  setBadge: (count) => ipcRenderer.send('dock:badge', count),
  /** This app's own updates (the phone's over-the-air updates do not reach it). */
  updates: {
    version: () => ipcRenderer.invoke('update:version'),
    /** { status: 'ready' | 'none' | 'error', version? } */
    check: () => ipcRenderer.invoke('update:check'),
    /** Install the downloaded update and open again; false when there is none. */
    restart: () => ipcRenderer.invoke('update:restart'),
    onReady: (fn) => {
      const listener = (_event, version) => fn(version)
      ipcRenderer.on('update:ready', listener)
      return () => ipcRenderer.removeListener('update:ready', listener)
    },
  },
  /** Bring the window forward (a notification was clicked). */
  focus: () => ipcRenderer.send('window:focus'),
})
