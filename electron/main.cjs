// 1GBagpack desktop shell (Electron).
//
// The floating bag IS the app. It sits on your screen above every window (Pinterest in Chrome,
// Figma, a video…), you throw things into it, it digests them in the background and burps the
// style name. The full bag window only opens when you ask for it.
//
// - Bag window: tiny, frameless, transparent, always on top, on all desktops and over full-screen
//   apps. Drag it anywhere; it snaps to the nearest screen edge and remembers where it lives.
// - Digest runs in a hidden renderer (the full app, never shown unless opened).
// - Tray icon + global hotkeys: Ctrl/Cmd+Shift+B record screen, Ctrl/Cmd+Shift+V throw clipboard.
// - Starts at login so the bag is always there; closing the big window just hides it.
// - URL capture in a hidden real Chromium window; agent snapshot + MCP inbox on disk.
const { app, BrowserWindow, protocol, net, ipcMain, globalShortcut, session, desktopCapturer, dialog, shell, Menu, Tray, screen, clipboard, ClipboardItem, nativeImage, Notification } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

const OUT = path.join(__dirname, "..", "out");
const DEV_URL = process.env.ELECTRON_START_URL;
const USER = app.getPath("userData");
const SNAPSHOT = path.join(USER, "bag.json");
const INBOX = path.join(USER, "inbox");
const PREFS = path.join(USER, "desktop.json");
const ICON = path.join(__dirname, "..", "build", "icon.png");

// Bag window geometry. The bag is always drawn at the bottom-centre of its window; the window
// grows upward/sideways for the style chip or the peek panel and shrinks back afterwards.
const BAG = { w: 116, h: 128 };

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();

let main = null;
let float = null;
let tray = null;
let quitting = false;
let prefs = { x: null, y: null, startAtLogin: true, floating: true };
try { prefs = { ...prefs, ...JSON.parse(fs.readFileSync(PREFS, "utf8")) }; } catch {}
const savePrefs = () => fs.writeFile(PREFS, JSON.stringify(prefs), () => {});

const pageUrl = (p = "") => (DEV_URL ? `${DEV_URL.replace(/\/$/, "")}/${p}` : `app://bundle/${p}`);

function serveExport() {
  protocol.handle("app", (req) => {
    const u = new URL(req.url);
    let file = path.normalize(path.join(OUT, decodeURIComponent(u.pathname)));
    if (!file.startsWith(OUT)) return new Response("forbidden", { status: 403 });
    try {
      if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    } catch {
      if (!path.extname(file) && fs.existsSync(file + ".html")) file += ".html";
    }
    if (!fs.existsSync(file)) return new Response("not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

const secure = { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, "preload.cjs"), backgroundThrottling: false };

function lockDown(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("app://") && !(DEV_URL && url.startsWith(DEV_URL))) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); }
  });
}

// ---------------- the full bag (hidden worker until opened) ----------------
function createMain() {
  main = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 600, backgroundColor: "#14110e", title: "1GBagpack",
    autoHideMenuBar: true, show: false, icon: fs.existsSync(ICON) ? ICON : undefined, webPreferences: secure,
  });
  lockDown(main);
  // Closing the big window only hides it: digestion keeps running and the bag stays on screen.
  main.on("close", (e) => { if (!quitting) { e.preventDefault(); main.hide(); } });
  main.on("closed", () => (main = null));
  main.loadURL(pageUrl(""));
}

function openBag(refId, view) {
  if (!main) createMain();
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
  if (refId) main.webContents.send("bag:open", refId, view);
}

const toMain = (channel, ...args) => { if (!main) createMain(); main.webContents.send(channel, ...args); };

// ---------------- the floating bag ----------------
function clampToWorkArea(x, y, w, h) {
  const d = screen.getDisplayNearestPoint({ x: Math.round(x + w / 2), y: Math.round(y + h / 2) });
  const a = d.workArea;
  return { x: Math.round(Math.min(Math.max(x, a.x), a.x + a.width - w)), y: Math.round(Math.min(Math.max(y, a.y), a.y + a.height - h)), area: a };
}

function createFloat() {
  if (float) { float.showInactive(); return; }
  const { workArea } = screen.getPrimaryDisplay();
  const start = prefs.x != null ? clampToWorkArea(prefs.x, prefs.y, BAG.w, BAG.h) : { x: workArea.x + workArea.width - BAG.w - 8, y: workArea.y + Math.round(workArea.height * 0.62) };
  float = new BrowserWindow({
    width: BAG.w, height: BAG.h, x: start.x, y: start.y,
    frame: false, transparent: true, resizable: false, movable: true, minimizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false, show: false, focusable: true, title: "1GBagpack bag",
    webPreferences: secure,
  });
  float.setAlwaysOnTop(true, "screen-saver");
  float.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  lockDown(float);
  float.loadURL(pageUrl("float/"));
  float.once("ready-to-show", () => float.showInactive()); // never steal focus from Pinterest
  float.on("closed", () => (float = null));
}

/** Resize the bag window keeping the bag itself (bottom-centre) exactly where it is on screen. */
function resizeFloat(w, h) {
  if (!float) return;
  const b = float.getBounds();
  const cx = b.x + b.width / 2, bottom = b.y + b.height;
  const c = clampToWorkArea(cx - w / 2, bottom - h, w, h);
  float.setBounds({ x: c.x, y: c.y, width: w, height: h });
}

let dragStart = null;
function snapFloat() {
  if (!float) return;
  const b = float.getBounds();
  // Snap the bag (not the whole expanded window) to the nearest left/right edge if close.
  const bagX = b.x + (b.width - BAG.w) / 2;
  const { area } = clampToWorkArea(b.x, b.y, b.width, b.height);
  let nx = bagX;
  if (bagX - area.x < 60) nx = area.x + 4;
  else if (area.x + area.width - (bagX + BAG.w) < 60) nx = area.x + area.width - BAG.w - 4;
  const c = clampToWorkArea(nx - (b.width - BAG.w) / 2, b.y, b.width, b.height);
  float.setBounds({ ...b, x: c.x, y: c.y });
  prefs.x = c.x + (b.width - BAG.w) / 2; prefs.y = c.y + b.height - BAG.h;
  savePrefs();
}

// ---------------- throwing from outside the big window ----------------
const IMG_EXT = /\.(png|jpe?g|webp|gif|avif)(\?|$)/i;
/** Fetch a dragged image URL (no CORS in the main process). Pinterest thumbs → originals. */
async function fetchImage(url) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error("only http(s)");
  const candidates = [url];
  if (/pinimg\.com$/.test(u.hostname) && /\/\d+x(\d+)?\//.test(u.pathname)) {
    candidates.unshift(url.replace(/\/\d+x(\d+)?\//, "/originals/"), url.replace(/\/\d+x(\d+)?\//, "/736x/"));
  }
  for (const c of candidates) {
    try {
      const res = await net.fetch(c, { headers: { accept: "image/*" } });
      const type = (res.headers.get("content-type") || "").split(";")[0];
      if (!res.ok || !type.startsWith("image/")) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 30 * 1024 * 1024) throw new Error("image too large");
      return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), mime: type, name: decodeURIComponent(path.basename(new URL(c).pathname)) || "image" };
    } catch {}
  }
  throw new Error("couldn't download that image");
}

async function throwClipboard() {
  // Electron 45+: async clipboard with ClipboardItems (an image copied from a browser arrives as image/png).
  try {
    for (const item of await clipboard.read()) {
      const type = item.types.find((t) => /^image\//.test(t));
      if (type) {
        const blob = await item.getType(type);
        toMain("bag:throw", { data: await blob.arrayBuffer(), mime: blob.type || type, name: `Clipboard ${new Date().toLocaleTimeString()}`, via: "paste" });
        return true;
      }
    }
  } catch {}
  const text = (await clipboard.readText().catch(() => "")).trim();
  if (/^https?:\/\/\S+$/.test(text)) {
    if (IMG_EXT.test(text) || /pinimg\.com/.test(text)) {
      try { toMain("bag:throw", { ...(await fetchImage(text)), via: "paste", sourceUrl: text }); return true; } catch {}
    }
    const buf = Buffer.from(text);
    toMain("bag:throw", { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), mime: "text/uri-list", name: text, via: "paste", sourceUrl: text });
    return true;
  }
  float?.webContents.send("float:flash", "Clipboard has no image or link");
  return false;
}

// ---------------- URL capture in a real browser ----------------
const COLLECT = `(() => {
  const out = [];
  for (const sheet of [...document.styleSheets]) { try { for (const r of [...sheet.cssRules]) out.push(r.cssText); } catch (e) {} }
  const props = ["color","background-color","background-image","font-family","font-size","border-radius","box-shadow","transition-timing-function","transition-duration","animation-timing-function","animation-duration","backdrop-filter"];
  const els = [...document.querySelectorAll("body, body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && r.top < innerHeight * 2; }).slice(0, 1500);
  for (const el of els) { const cs = getComputedStyle(el); out.push("x{" + props.map((p) => p + ":" + cs.getPropertyValue(p)).join(";") + "}"); }
  const root = getComputedStyle(document.documentElement);
  const vars = []; for (const n of root) if (n.startsWith("--")) vars.push(n + ":" + root.getPropertyValue(n));
  out.push(":root{" + vars.join(";") + "}");
  const fonts = {}; for (const el of els) { const f = getComputedStyle(el).fontFamily.split(",")[0].replace(/["']/g, "").trim(); if (f) fonts[f] = (fonts[f] || 0) + 1; }
  return { html: document.documentElement.outerHTML.slice(0, 2000000), css: out.join("\\n").slice(0, 3000000), fonts: Object.entries(fonts).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([family, count]) => ({ family, count })) };
})()`;

async function captureUrl(url) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error("only http(s) URLs");
  const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: "capture" } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.session.on("will-download", (e) => e.preventDefault());
  win.webContents.setAudioMuted(true);
  try {
    await Promise.race([win.loadURL(u.toString()), new Promise((_, rej) => setTimeout(() => rej(new Error("page took too long")), 25000))]);
    await new Promise((r) => setTimeout(r, 1800));
    const facts = await win.webContents.executeJavaScript(COLLECT, true);
    const png = (await win.webContents.capturePage()).toPNG();
    return { png: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength), ...facts };
  } finally {
    win.destroy();
  }
}

// ---------------- AI rebuild renderer ----------------
// Renders model-written HTML in a hidden window with JavaScript disabled, at the exact canvas
// size, and returns a PNG for scoring. The HTML is written to a temp file (no data-URL limits).
const os = require("node:os");
async function renderHtml(html, width, height) {
  const w = Math.max(64, Math.min(2000, Math.round(width))), h = Math.max(64, Math.min(4000, Math.round(height)));
  const file = path.join(os.tmpdir(), `bagpack-render-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(file, String(html));
  const win = new BrowserWindow({ show: false, width: w, height: h, useContentSize: true, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: "render", zoomFactor: 1 } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  try {
    await Promise.race([win.loadFile(file), new Promise((r) => setTimeout(r, 12000))]);
    await new Promise((r) => setTimeout(r, 900)); // web fonts
    const png = (await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h })).toPNG();
    return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength);
  } finally {
    win.destroy();
    fs.rm(file, () => {});
  }
}

// ---------------- inbox for agents (MCP bag_throw) ----------------
const MIME = { ".url": "text/uri-list", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime" };
function drainInbox() {
  if (!main) return;
  for (const f of fs.readdirSync(INBOX)) {
    const p = path.join(INBOX, f);
    const mime = MIME[path.extname(f).toLowerCase()];
    if (!mime) continue;
    try {
      const buf = fs.readFileSync(p);
      let sourceUrl;
      try { sourceUrl = JSON.parse(fs.readFileSync(p + ".json", "utf8")).sourceUrl; } catch {}
      if (mime === "text/uri-list") sourceUrl = buf.toString("utf8").trim();
      main.webContents.send("bag:throw", { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), mime, name: f.replace(/^\d+-/, ""), via: "mcp", sourceUrl });
      fs.rmSync(p); fs.rmSync(p + ".json", { force: true });
    } catch {}
  }
}

// ---------------- tray ----------------
function buildTray() {
  const img = fs.existsSync(ICON) ? nativeImage.createFromPath(ICON).resize({ width: 18, height: 18 }) : nativeImage.createEmpty();
  if (!tray) {
    tray = new Tray(img);
    tray.setToolTip("1GBagpack — throw anything in the bag");
    tray.on("click", () => (float ? float.showInactive() : createFloat()));
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open bag", click: () => openBag() },
    { label: float ? "Hide floating bag" : "Show floating bag", click: () => { if (float) { float.close(); prefs.floating = false; } else { createFloat(); prefs.floating = true; } savePrefs(); setTimeout(buildTray, 50); } },
    { type: "separator" },
    { label: "Throw clipboard  (Ctrl+Shift+V)", click: throwClipboard },
    { label: "Record screen  (Ctrl+Shift+B)", click: () => toMain("bag:capture") },
    { type: "separator" },
    { label: "Start at login", type: "checkbox", checked: prefs.startAtLogin, click: (i) => { prefs.startAtLogin = i.checked; applyLogin(); savePrefs(); } },
    { label: "Quit 1GBagpack", click: () => { quitting = true; app.quit(); } },
  ]));
}
function applyLogin() {
  if (!app.isPackaged) return; // don't register the dev Electron binary
  app.setLoginItemSettings({ openAtLogin: prefs.startAtLogin, openAsHidden: true, args: ["--bag"] });
}

app.on("second-instance", () => { if (!float) createFloat(); float.showInactive(); });

app.whenReady().then(() => {
  fs.mkdirSync(INBOX, { recursive: true });
  if (!DEV_URL) serveExport();
  applyLogin();

  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ["screen", "window"] }).then((s) => cb({ video: s[0], audio: undefined })).catch(() => cb({}));
  }, { useSystemPicker: true });

  // full-app bridge
  ipcMain.handle("capture-url", (_e, url) => captureUrl(url));
  ipcMain.handle("render-html", (_e, html, w, h) => renderHtml(html, w, h));
  ipcMain.on("sync-snapshot", (_e, json) => { const tmp = SNAPSHOT + ".tmp"; fs.writeFile(tmp, json, (err) => !err && fs.rename(tmp, SNAPSHOT, () => {})); });
  ipcMain.handle("snapshot-path", () => SNAPSHOT);
  ipcMain.handle("save-file", async (_e, name, data) => {
    const parent = BrowserWindow.fromWebContents(_e.sender);
    const r = await (parent && parent.isVisible() ? dialog.showSaveDialog(parent, { defaultPath: name }) : dialog.showSaveDialog({ defaultPath: name }));
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, typeof data === "string" ? data : Buffer.from(data));
    return r.filePath;
  });
  ipcMain.on("mascot", (_e, m) => float && float.webContents.send("mascot", m));
  ipcMain.on("toggle-floating", (_e, on) => { if (on) createFloat(); else if (float) float.close(); prefs.floating = !!on; savePrefs(); buildTray(); });

  // floating bag → hidden worker. The big window is never brought forward by a throw.
  ipcMain.on("float:throw", (_e, p) => toMain("bag:throw", p));
  ipcMain.handle("float:throw-image-url", async (_e, url, pageUrlStr) => {
    try {
      const img = await fetchImage(url);
      const host = (() => { try { return new URL(pageUrlStr || url).hostname.replace(/^www\./, ""); } catch { return ""; } })();
      if (/pinterest|pinimg/.test(host + url)) img.name = `Pinterest pin · ${new Date().toLocaleTimeString()}`;
      else if (host) img.name = `${host} · ${img.name}`;
      toMain("bag:throw", { ...img, via: "drop", sourceUrl: pageUrlStr || url });
      return true;
    }
    catch { return false; }
  });
  ipcMain.on("float:clipboard", () => throwClipboard());
  ipcMain.on("float:open", (_e, refId, view) => openBag(refId, view));
  ipcMain.on("float:ai", (_e, refId, cancel) => toMain("bag:ai", refId, cancel));
  ipcMain.on("notify", (_e, title, body, refId) => {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: `1GBagpack · ${title}`, body, icon: fs.existsSync(ICON) ? ICON : undefined, silent: false });
    if (refId) n.on("click", () => openBag(refId, "rebuild"));
    n.show();
  });
  ipcMain.on("float:record", () => toMain("bag:capture"));
  ipcMain.on("float:pause", (_e, paused) => toMain("bag:pause", !!paused));
  ipcMain.on("float:resize", (_e, w, h) => resizeFloat(Math.round(w), Math.round(h)));
  ipcMain.on("float:drag-start", () => { if (float) dragStart = { b: float.getBounds(), p: screen.getCursorScreenPoint() }; });
  ipcMain.on("float:drag", () => {
    if (!float || !dragStart) return;
    const p = screen.getCursorScreenPoint();
    float.setBounds({ ...dragStart.b, x: dragStart.b.x + p.x - dragStart.p.x, y: dragStart.b.y + p.y - dragStart.p.y });
  });
  ipcMain.on("float:drag-end", () => { dragStart = null; snapFloat(); });
  ipcMain.on("float:menu", () => {
    Menu.buildFromTemplate([
      { label: "Open bag", click: () => openBag() },
      { label: "✨ AI rebuild last throw", click: () => toMain("bag:ai", "last", false) },
      { label: "Throw clipboard", accelerator: "CmdOrCtrl+Shift+V", click: throwClipboard },
      { label: "Record screen", accelerator: "CmdOrCtrl+Shift+B", click: () => toMain("bag:capture") },
      { type: "separator" },
      { label: "Hide bag (tray icon brings it back)", click: () => { float?.close(); prefs.floating = false; savePrefs(); buildTray(); } },
      { label: "Quit", click: () => { quitting = true; app.quit(); } },
    ]).popup({ window: float });
  });

  globalShortcut.register("CommandOrControl+Shift+B", () => toMain("bag:capture"));
  globalShortcut.register("CommandOrControl+Shift+V", () => throwClipboard());

  createMain();                       // hidden worker: digests, stores, syncs
  if (prefs.floating) createFloat();  // the bag is what you see
  buildTray();

  fs.watch(INBOX, () => setTimeout(drainInbox, 150));
  main.webContents.once("did-finish-load", () => setTimeout(drainInbox, 1500));
  app.on("activate", () => openBag());
});

app.on("before-quit", () => (quitting = true));
app.on("will-quit", () => globalShortcut.unregisterAll());
// The bag lives in the tray: closing windows never quits.
app.on("window-all-closed", () => {});
