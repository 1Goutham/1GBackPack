// Records the motion fixture to WebM with Playwright (ground truth in bench/fixtures/motion.html).
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
(async () => {
  const dir = path.join(__dirname, "..", "bench", "fixtures");
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir, size: { width: 1280, height: 720 } } });
  const p = await ctx.newPage();
  await p.goto("file://" + path.join(dir, "motion.html"));
  await p.waitForTimeout(2600);
  const v = p.video();
  await ctx.close();
  const out = path.join(dir, "motion.webm");
  fs.renameSync(await v.path(), out);
  await b.close();
  console.log("wrote", out, fs.statSync(out).size);
})();
