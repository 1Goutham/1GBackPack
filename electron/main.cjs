// 1GBagpack desktop shell (Electron).
// - Serves the Next.js static export over app:// (no server, works offline).
// - Floating, always-on-top bag window that accepts drops from any app.
// - Global hotkey Ctrl/Cmd+Shift+B records the screen (up to 30 s) into the bag.
// - URL capture in a hidden real Chromium window: screenshot + computed CSS + scripts.
// - Mirrors an agent snapshot to disk for the MCP server and watches an inbox for bag_throw.
const { app, BrowserWindow, protocol, net, ipcMain, globalShortcut, session, desktopCapturer, dialog, shell, Menu, screen } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

const OUT = path.join(__dirname, "..", "out");
const DEV_URL = process.env.ELECTRON_START_URL;
const USER = app.getPath("userData");
const SNAPSHOT = path.join(USER, "bag.json");
const INBOX = path.join(USER, "inbox");
const ICON = path.join(__dirname, "..", "build", "icon.png");

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

let main = null;
let float = null;
const pageUrl = (p = "") => (DEV_URL ? `${DEV_URL.replace(/\/$/, "")}/${p}` : `app://bundle/${p}`);

function serveExport() {
  protocol.handle("app", (req) => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname);
    let file = path.normalize(path.join(OUT, rel));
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

const secure = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  preload: path.join(__dirname, "preload.cjs"),
};

function lockDown(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("app://") && !(DEV_URL && url.startsWith(DEV_URL))) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); }
  });
}

function createMain() {
  main = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 600, backgroundColor: "#14110e", title: "1GBagpack",
    autoHideMenuBar: true, show: false, icon: fs.existsSync(ICON) ? ICON : undefined, webPreferences: secure,
  });
  lockDown(main);
  main.once("ready-to-show", () => main.show());
  main.on("closed", () => { main = null; if (float) float.close(); });
  main.loadURL(pageUrl(""));
}

function createFloat() {
  if (float) return float.show();
  const { workArea } = screen.getPrimaryDisplay();
  float = new BrowserWindow({
    width: 260, height: 190, x: workArea.x + workArea.width - 280, y: workArea.y + workArea.height - 210,
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
    focusable: true, webPreferences: secure,
  });
  float.setAlwaysOnTop(true, "floating");
  float.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  lockDown(float);
  float.loadURL(pageUrl("float/"));
  float.on("closed", () => (float = null));
}

function showMain() {
  if (!main) createMain();
  else { if (main.isMinimized()) main.restore(); main.show(); main.focus(); }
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
  const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: false, partition: "capture" } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.session.on("will-download", (e) => e.preventDefault());
  win.webContents.setAudioMuted(true);
  try {
    await Promise.race([win.loadURL(u.toString(), { userAgent: undefined }), new Promise((_, rej) => setTimeout(() => rej(new Error("page took too long")), 25000))]);
    await new Promise((r) => setTimeout(r, 1800)); // let fonts, hero animations settle
    const facts = await win.webContents.executeJavaScript(COLLECT, true);
    const img = await win.webContents.capturePage();
    const png = img.toPNG();
    return { png: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength), ...facts };
  } finally {
    win.destroy();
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

app.whenReady().then(() => {
  fs.mkdirSync(INBOX, { recursive: true });
  if (!DEV_URL) serveExport();

  // getDisplayMedia → the system picker (or the primary screen where no picker exists).
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ["screen", "window"] }).then((s) => cb({ video: s[0], audio: undefined })).catch(() => cb({}));
  }, { useSystemPicker: true });

  ipcMain.handle("capture-url", (_e, url) => captureUrl(url));
  ipcMain.on("sync-snapshot", (_e, json) => {
    const tmp = SNAPSHOT + ".tmp";
    fs.writeFile(tmp, json, (err) => !err && fs.rename(tmp, SNAPSHOT, () => {}));
  });
  ipcMain.handle("snapshot-path", () => SNAPSHOT);
  ipcMain.handle("save-file", async (_e, name, data) => {
    const r = await dialog.showSaveDialog(main, { defaultPath: name });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, typeof data === "string" ? data : Buffer.from(data));
    return r.filePath;
  });
  ipcMain.on("float:throw", (_e, payload) => { showMain(); main.webContents.send("bag:throw", payload); });
  ipcMain.on("float:open", () => showMain());
  ipcMain.on("float:menu", () => {
    Menu.buildFromTemplate([
      { label: "Open bag", click: showMain },
      { label: "Record screen (Ctrl+Shift+B)", click: () => { showMain(); main.webContents.send("bag:capture"); } },
      { type: "separator" },
      { label: "Hide floating bag", click: () => float && float.close() },
    ]).popup({ window: float });
  });
  ipcMain.on("toggle-floating", (_e, on) => (on ? createFloat() : float && float.close()));
  ipcMain.on("mascot", (_e, m) => float && float.webContents.send("mascot", m));

  globalShortcut.register("CommandOrControl+Shift+B", () => { showMain(); main.webContents.send("bag:capture"); });

  createMain();
  createFloat();
  fs.watch(INBOX, () => setTimeout(drainInbox, 150));
  main.webContents.once("did-finish-load", () => setTimeout(drainInbox, 1500));

  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createMain(); });
});

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
