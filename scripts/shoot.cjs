// Renders bench fixtures to PNG with Playwright (Chromium).
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
(async () => {
  const dir = path.join(__dirname, "..", "bench", "fixtures");
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".html"))) {
    await p.goto("file://" + path.join(dir, f));
    await p.screenshot({ path: path.join(dir, f.replace(".html", ".png")) });
  }
  await b.close();
})();
