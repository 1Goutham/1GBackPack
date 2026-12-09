# 1GBagpack

**A design-intelligence engine: throw any visual reference into the bag, and it returns a verified, machine-readable recipe to rebuild it.**

Drop a screenshot, a screen recording or a URL. 1GBagpack measures its **Design Genome** (palette in OKLCH, grid and spacing, type scale, materials, fitted motion curves, probable stack, each claim with a confidence score). It compiles the genome into tokens and code, renders the rebuild, scores it against the source and repairs it until it passes.

Everything runs on your machine and costs $0. A model is optional: local Ollama, or your own Claude key.

- **Web app** (Next.js 16) deploys to Vercel.
- **Desktop app** (Electron, Windows `.exe` + macOS/Linux): a floating bag that stays on your screen over Pinterest or any app. Drop inspiration on it without opening anything.
- **MCP server** gives Claude Code, Claude Desktop or Cursor access to your bag and your taste.

---

## Quick start

```bash
npm install
npm run dev            # http://localhost:3000 — click “Try 4 demo references”
```

| Command | What it does |
|---|---|
| `npm run dev` | Web app in dev mode |
| `npm run build && npm start` | Production web build (what Vercel runs) |
| `npm run bench` | Mini Bag-Bench: perception + rebuild loop against fixtures with known ground truth |
| `npm run build:mcp` | Bundle the MCP server to `mcp/dist/server.mjs` |
| `npm run build:desktop` | Static export for Electron (`out/`) |
| `npm run electron:start` | Run the desktop app from `out/` |
| `npm run dist:win` | Windows NSIS installer + portable `.exe` (on Windows, or Linux with Wine) |
| `npm run dist:win:portable` | Portable `.exe` only (works on Linux without Wine) |

## AI rebuild — reference → working page, verified

Open any reference and press **Rebuild**. The default mode is **AI rebuild**:

1. The model (your Claude key, or local Ollama) gets the reference image plus the **measured genome**: exact colours, measured boxes in px, grid, type scale, radii, materials and motion curves. It writes a complete HTML/CSS page with the real text, closest fonts, layout and CSS entrance motion. Photos are reused as crops of the source, which you can switch off.
2. You watch it think and write: the page assembles live in a sandboxed preview while it streams.
3. 1GBagpack **renders the page** (real Chromium on desktop, a DOM rasteriser on the web) and **scores it** against the reference: SSIM, layout overlap and palette ΔE.
4. The render and a plain-language diagnosis go back to the model ("top-right: source #0b0d14, yours #2a2f45 …"). It revises, and the loop repeats until the score passes or the round budget runs out. The best round is kept, so the result never regresses.
5. Compare with the slider, side-by-side view or diff heatmap, then export the **HTML page** or **convert it to React + Tailwind + framer-motion** with one more call.

Safety: model output is sanitised (no scripts, no external images, only Google Fonts links) and rendered with JavaScript disabled. Your key stays on your device and is sent only to the API. Each round shows its token usage and an approximate cost (about $0.05–0.25 per round on Claude Opus 5.5).

The original **Skeleton** mode (free, deterministic, no model) is still one tab away.

## Deploy to Vercel

1. Push this repo to GitHub.
2. In Vercel, use **Add New → Project** and import the repo. The framework is detected as Next.js, so you don't need to change any settings.
3. Deploy.

The only server code is `app/api/inspect/route.web.ts`, which fetches a URL plus its stylesheets and preview image server-side, then extracts tokens, fonts, easings and stack fingerprints. It blocks private or loopback addresses on every redirect hop to prevent SSRF. Everything else runs in the visitor's browser: media and genomes live in IndexedDB on their device.

## Windows .exe

CI (`.github/workflows/build.yml`) builds `1GBagpack-Setup-x.y.z.exe` (installer) and `1GBagpack-Portable-x.y.z.exe` on a `windows-latest` runner for every push to `main` and `claude/**`, and on tags. Download them from the run's **Artifacts**. Push a tag like `v0.1.0` and both files are attached to a GitHub Release.

To build locally on Windows: `npm ci && npm run dist:win`. The builds aren't code-signed yet, so SmartScreen will warn. SignPath Foundation offers free signing for open-source projects.

### The floating bag (desktop)

The bag is the app. After install it sits on your screen above every window, including Chrome with Pinterest open, Figma and full-screen video. It starts at login and lives in the tray.

- **Throw without leaving Pinterest.** Drag a pin's image onto the bag. It downloads the original resolution (Pinterest thumbnails are upgraded to `/originals/`) and keeps the pin URL as provenance. Files from Finder or Explorer, links, Behance and Dribbble images work the same way.
- **The bag digests in the background.** It gulps, chews (fill = progress) and burps the style name (e.g. “Dark SaaS glow · 0.90”). The full app window is never brought forward.
- **One-click AI rebuild from the bag:** in the peek panel, press **✨ Rebuild** on any throw (or right-click → *AI rebuild last throw*). It runs in the background while the bag shows progress (“✨ rebuilding · round 2/3 · 0.81”). When it's done you get a notification and a score, plus **Compare** (opens the side-by-side), **HTML** (copy) and **Save**. You don't need to open the app.
- **Click** the bag to peek at your last throws with style and confidence, plus Paste, Record, Pause and Open. **Double-click** opens the full bag. **Drag** moves it anywhere; it snaps to the screen edge and remembers its spot. **Right-click** opens the menu.
- **Ctrl/Cmd+Shift+V** throws whatever is on the clipboard (a copied image or a link). **Ctrl/Cmd+Shift+B** starts or stops a screen recording (up to 30 s). Both work system-wide.
- Closing the full window only hides it. Quit from the tray. **Start at login** is on by default and can be toggled in the tray menu.
- Thrown URLs are captured in a hidden real Chromium window (screenshot + computed CSS + live DOM), so you get the true tokens, not just pixels.
- **Agent sync:** the bag snapshot is mirrored to `%APPDATA%/1GBagpack/bag.json`, and `bag_throw` drops files into `…/inbox`.

## MCP server (agents)

```bash
npm run build:mcp
claude mcp add 1gbagpack -- node /path/to/repo/mcp/dist/server.mjs
```

The server reads the desktop app's snapshot by default. When you use the web app, export **Settings → Agents → bag.json** and set `BAGPACK_FILE=/path/to/bag.json`.

| Tool | Purpose |
|---|---|
| `bag_search` | “glassy dark hero with spring motion” → refs with #number and id |
| `bag_get_genome` | Full genome JSON + `recreate.md` |
| `bag_rebuild` | Compile to `recreate.md`, DTCG tokens, Tailwind v4, React + Framer Motion, GSAP, HTML, GLSL, Figma variables |
| `bag_blend` | “layout from #3, palette from #7, motion from #12” |
| `bag_taste_profile` | `taste.md`: what the user likes, learned from saves, rebuilds and rejections |
| `bag_throw` | Add a file path, URL or base64 screenshot (e.g. the agent's own output for review) |

## How it works

```
Throw ─► Digest ─────────────────────────────────► Unpack ─► Rebuild
drop      colour     k-means++ in OKLab, roles,        search    compile genome → scene + targets
paste     structure  XY-cut segmentation, grid,        group     render (software rasteriser)
record    type       line metrics, scale ratio          map       compare: SSIM · palette ΔE · layout IoU
URL       material   grain, glow, glass, shadows        blend     repair weakest metric, keep only
          motion     scene cuts, per-region tracking,   taste     improvements, until ≥ threshold
                     joint duration + cubic-bezier fit
          lineage / stack   scored families, noisy-OR evidence, DOM fingerprints
          model (optional)  Ollama / Claude judge only what needs taste
```

- **Measure first.** Colour, layout, spacing, type metrics and motion are deterministic code in `lib/perception/*`. They're pure TypeScript, so the same engine runs in the browser, in Electron and in the MCP server.
- **Every claim shows its confidence**, tagged `m` (measured), `dom` (live CSS), `h` (heuristic) or `ai` (model).
- **Verify, don't vibe.** `lib/rebuild/loop.ts` renders the exact primitives the generated HTML/React uses, scores them against the source, and greedily repairs (recolour, or re-measure the worst region), accepting a change only if the score rises. Every iteration is kept for the studio timeline.
- **The mascot is status.** Idle, hungry, gulp, chewing (fill = progress), full (queue > 10), burp (shows the style chip), confused (low confidence or failure), sleeping (paused). Reduced-motion mode swaps it for a static icon with a progress ring.

### Bag-Bench (mini)

`npm run bench` checks background and accent colour error, style lineage, rebuild similarity, and motion curve, duration and stagger against ground truth:

```
dark-saas  bg ΔE 0.0 · accent ΔE 2.7 · Dark SaaS glow 0.90 ✓ · rebuild 0.857
swiss      bg ΔE 0.0 · accent ΔE 0.0 · Swiss / International 0.85 ✓ · rebuild 0.868
brutal     bg ΔE 0.0 · accent ΔE 0.0 · Neo-brutalist 0.81 ✓ · rebuild 0.880
motion     3 staggered cards → ease-out-quint ×3, duration ±2 %, stagger 146–156 ms (truth 150)
Bag-Bench mini: 10/10 checks passed
```

Fixtures live in `bench/fixtures`. Regenerate them with `npm run bench:fixtures` (needs Playwright).

## Spec → implementation notes

Where this build differs from the product spec, and why:

| Spec | Here | Why |
|---|---|---|
| Tauri 2 + Rust core | Electron + TypeScript engine | One codebase across Vercel, desktop and MCP. The perception code is portable to Rust later. |
| OpenCV / ffmpeg | Pure-TS CV (OKLab k-means, Sobel, XY-cut, SSIM, region tracking) plus browser video decode | No native deps and no install step; fast enough (~150–300 ms per image) |
| Rive mascot | SVG + Framer Motion state machine | Same states, driven by real queue and progress data |
| SigLIP/CLIP + sqlite-vec | Per-dimension feature embeddings + IndexedDB | Search along one axis (style, palette, layout, motion) with no model download |
| Glyph-embedding font index | Stroke/rhythm classifier + curated free/paid index; real names from live CSS | A font-embedding index is the next step |
| Local coder model for code | Deterministic template compilers per target | Templates keep output exact; the verify loop scores what ships |
| Bag-Bench, 300 refs | 4 fixtures with exact ground truth | The harness is in place to grow it |
| Browser extension / phone share | PWA share target (`?url=`); desktop captures live DOM | Extension not built yet |

Rebuilds are labelled **study**. Provenance is kept for every item, and shared bags carry no media unless the owner opts in.
