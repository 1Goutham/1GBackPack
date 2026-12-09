// Narrow, typed bridge (see lib/desktop.ts). No Node APIs reach the page.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("bagpack", {
  platform: process.platform,
  // full app (hidden worker + window)
  captureUrl: (url) => ipcRenderer.invoke("capture-url", String(url)),
  renderHtml: (html, w, h) => ipcRenderer.invoke("render-html", String(html), Number(w), Number(h)),
  syncSnapshot: (json) => ipcRenderer.send("sync-snapshot", String(json)),
  snapshotPath: () => ipcRenderer.invoke("snapshot-path"),
  saveFile: (name, data) => ipcRenderer.invoke("save-file", String(name), data),
  onThrow: (cb) => ipcRenderer.on("bag:throw", (_e, p) => cb(p)),
  onCapture: (cb) => ipcRenderer.on("bag:capture", () => cb()),
  onPause: (cb) => ipcRenderer.on("bag:pause", (_e, v) => cb(!!v)),
  onOpenRef: (cb) => ipcRenderer.on("bag:open", (_e, id, view) => cb(String(id), view)),
  onAi: (cb) => ipcRenderer.on("bag:ai", (_e, id, cancel) => cb(String(id), !!cancel)),
  notify: (title, body, refId) => ipcRenderer.send("notify", String(title), String(body), refId ? String(refId) : ""),
  toggleFloating: (on) => ipcRenderer.send("toggle-floating", !!on),
  mascot: (m) => ipcRenderer.send("mascot", m),
  // floating bag
  onMascot: (cb) => ipcRenderer.on("mascot", (_e, m) => cb(m)),
  onFlash: (cb) => ipcRenderer.on("float:flash", (_e, t) => cb(String(t))),
  floatThrow: (p) => ipcRenderer.send("float:throw", p),
  floatThrowImageUrl: (url, page) => ipcRenderer.invoke("float:throw-image-url", String(url), page ? String(page) : ""),
  floatClipboard: () => ipcRenderer.send("float:clipboard"),
  floatOpen: (id, view) => ipcRenderer.send("float:open", id ? String(id) : undefined, view === "rebuild" ? "rebuild" : undefined),
  floatAi: (id, cancel) => ipcRenderer.send("float:ai", String(id), !!cancel),
  floatRecord: () => ipcRenderer.send("float:record"),
  floatPause: (v) => ipcRenderer.send("float:pause", !!v),
  floatMenu: () => ipcRenderer.send("float:menu"),
  floatResize: (w, h) => ipcRenderer.send("float:resize", Number(w), Number(h)),
  floatDragStart: () => ipcRenderer.send("float:drag-start"),
  floatDrag: () => ipcRenderer.send("float:drag"),
  floatDragEnd: () => ipcRenderer.send("float:drag-end"),
});
