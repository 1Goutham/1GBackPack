// Narrow, typed bridge (see lib/desktop.ts). No Node APIs reach the page.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("bagpack", {
  platform: process.platform,
  captureUrl: (url) => ipcRenderer.invoke("capture-url", String(url)),
  syncSnapshot: (json) => ipcRenderer.send("sync-snapshot", String(json)),
  snapshotPath: () => ipcRenderer.invoke("snapshot-path"),
  saveFile: (name, data) => ipcRenderer.invoke("save-file", String(name), data),
  onThrow: (cb) => ipcRenderer.on("bag:throw", (_e, p) => cb(p)),
  onCapture: (cb) => ipcRenderer.on("bag:capture", () => cb()),
  toggleFloating: (on) => ipcRenderer.send("toggle-floating", !!on),
  // floating window
  floatThrow: (p) => ipcRenderer.send("float:throw", p),
  floatOpen: () => ipcRenderer.send("float:open"),
  floatMenu: () => ipcRenderer.send("float:menu"),
  mascot: (m) => ipcRenderer.send("mascot", m),
  onMascot: (cb) => ipcRenderer.on("mascot", (_e, m) => cb(m)),
  pathForFile: (f) => (webUtils ? webUtils.getPathForFile(f) : ""),
});
