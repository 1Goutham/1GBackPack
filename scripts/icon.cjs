// Renders public/icon.svg to build/icon.png (512px) for electron-builder.
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
(async () => {
  const svg = fs.readFileSync(path.join(__dirname, "..", "public", "icon.svg"), "utf8");
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 512, height: 512 } });
  await p.setContent(`<html><body style="margin:0;background:transparent">${svg.replace("<svg ", '<svg width="512" height="512" ')}</body></html>`);
  await p.screenshot({ path: path.join(__dirname, "..", "build", "icon.png"), omitBackground: true });
  await b.close();
})();
