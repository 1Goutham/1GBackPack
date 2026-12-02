# 1GBagpack

**A design-intelligence engine: throw any visual reference into the bag, and it returns a verified, machine-readable recipe to rebuild it.**

Drop a screenshot, a screen recording or a URL. 1GBagpack measures its **Design Genome** (palette in OKLCH, grid and spacing, type scale, materials, fitted motion curves, probable stack, each claim with a confidence score). It compiles the genome into tokens and code, renders the rebuild, scores it against the source and repairs it until it passes.

Everything runs on your machine and costs $0. A model is optional: local Ollama, or your own Claude key.

- **Web app** (Next.js 16) deploys to Vercel.
- **Desktop app** (Electron) ships as a Windows `.exe` (plus macOS and Linux builds), with a floating always-on-top bag and a global hotkey.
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

## Deploy to Vercel

1. Push this repo to GitHub.
2. In Vercel, use **Add New → Project** and import the repo. The framework is detected as Next.js, so you don't need to change any settings.
3. Deploy.

The only server code is `app/api/inspect/route.web.ts`, which fetches a URL plus its stylesheets and preview image server-side, then extracts tokens, fonts, easings and stack fingerprints. It blocks private or loopback addresses on every redirect hop to prevent SSRF. Everything else runs in the visitor's browser: media and genomes live in IndexedDB on their device.

## Windows .exe

CI (`.github/workflows/build.yml`) builds `1GBagpack-Setup-x.y.z.exe` (installer) and `1GBagpack-Portable-x.y.z.exe` on a `windows-latest` runner for every push to `main` and `claude/**`, and on tags. Download them from the run's **Artifacts**. Push a tag like `v0.1.0` and both files are attached to a GitHub Release.

To build locally on Windows: `npm ci && npm run dist:win`. The builds aren't code-signed yet, so SmartScreen will warn. SignPath Foundation offers free signing for open-source projects.

Desktop extras over the web app:
- **Floating bag**: a 96 px always-on-top window that accepts drops from any app. Double-click opens the bag; right-click opens the menu.
- **Ctrl/Cmd+Shift+B** records up to 30 s of screen system-wide, which is how reels get in.
- **Real URL capture**: a hidden Chromium window renders the page, screenshots it and reads the computed CSS and live DOM. That gives the true tokens, not just pixels.
- **Agent sync**: the bag snapshot is mirrored to `%APPDATA%/1GBagpack/bag.json`, and `bag_throw` drops files into `…/inbox`, which the app digests.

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
