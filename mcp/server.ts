#!/usr/bin/env node
// 1GBagpack MCP server — exposes the bag to coding agents (Claude Code, Claude Desktop, Cursor).
// Reads the agent snapshot the desktop app keeps in sync (or a bag.json exported from the web app).
// Every capability a person has in the UI is a tool here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { blend, DIMS, type Dim } from "../lib/blend";
import { compile, TARGETS, type TargetId } from "../lib/rebuild/compile";
import { sceneFromGenome } from "../lib/rebuild/loop";
import { search } from "../lib/search";
import { tasteMd, tasteProfile } from "../lib/taste";
import type { Genome, Reference } from "../lib/types";

function defaultSnapshot() {
  const home = os.homedir();
  const base = process.platform === "win32" ? process.env.APPDATA ?? path.join(home, "AppData", "Roaming")
    : process.platform === "darwin" ? path.join(home, "Library", "Application Support") : process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  return path.join(base, "1GBagpack", "bag.json");
}
const FILE = process.env.BAGPACK_FILE ?? defaultSnapshot();
const INBOX = process.env.BAGPACK_INBOX ?? path.join(path.dirname(FILE), "inbox");

interface SnapRef { id: string; n: number; name: string; kind: Reference["kind"]; provenance: Reference["provenance"]; rating: number; tags: string[]; rebuilds: Reference["rebuilds"]; genome: Genome }

function load(): SnapRef[] {
  if (!fs.existsSync(FILE)) throw new Error(`No bag snapshot at ${FILE}. Open the 1GBagpack desktop app (it writes this file), or export bag.json from the web app and set BAGPACK_FILE.`);
  const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  return data.references ?? [];
}
const asRef = (r: SnapRef) => ({ ...r, status: "ready", progress: 1, hash: r.id, mime: "", width: 0, height: 0 }) as unknown as Reference;
function find(refs: SnapRef[], key: string) {
  const k = key.replace(/^#/, "").trim();
  return refs.find((r) => r.id === k || String(r.n) === k || r.name.toLowerCase() === k.toLowerCase()) ?? refs.find((r) => r.name.toLowerCase().includes(k.toLowerCase()));
}
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const brief = (r: SnapRef) => `#${r.n} ${r.name} — ${r.genome.lineage.family.value} (${r.genome.lineage.family.confidence}) · ${r.genome.techniques.slice(0, 5).join(", ")} · id ${r.id}`;

const server = new McpServer({ name: "1gbagpack", version: "0.1.0" });

server.registerTool("bag_search", {
  title: "Search the bag",
  description: "Search saved design references by technique, style, colour, motion or stack (e.g. 'glassy dark hero with spring motion'). Returns refs with their #number and id.",
  inputSchema: { query: z.string().describe("Natural-language query"), limit: z.number().int().min(1).max(50).optional() },
}, async ({ query, limit }) => {
  const refs = load();
  const hits = search(refs.map(asRef), query).slice(0, limit ?? 10);
  if (!hits.length) return text(`No matches for "${query}". The bag has ${refs.length} references. Try a technique ("spring", "glass"), a style ("swiss") or a colour ("navy").`);
  return text(hits.map((h) => `${brief(h.ref as unknown as SnapRef)}  [matched: ${h.why.join(", ")}]`).join("\n"));
});

server.registerTool("bag_get_genome", {
  title: "Get a Design Genome",
  description: "Return the full Design Genome JSON (colour in OKLCH, layout/spacing, type scale, material, fitted motion curves, stack, every claim with a confidence) plus recreate.md, for one reference by #number, id or name.",
  inputSchema: { ref: z.string().describe("#number, id or name"), format: z.enum(["json", "markdown", "both"]).optional() },
}, async ({ ref, format }) => {
  const r = find(load(), ref);
  if (!r) return text(`No reference matches "${ref}".`);
  const md = compile("recreate.md", r.genome, sceneFromGenome(r.genome), r.name);
  const json = JSON.stringify({ id: r.id, n: r.n, name: r.name, provenance: r.provenance, genome: { ...r.genome, structure: { ...r.genome.structure, layout: `${r.genome.structure.layout.length} boxes (ask bag_rebuild for code)` } } }, null, 2);
  return text(format === "json" ? json : format === "markdown" ? md : `${md}\n\n---\n\n\`\`\`json\n${json}\n\`\`\``);
});

server.registerTool("bag_rebuild", {
  title: "Compile a rebuild",
  description: `Compile a reference's genome into a target: ${TARGETS.map((t) => t.id).join(", ")}. Rebuilds are studies; credit the original.`,
  inputSchema: { ref: z.string(), target: z.enum(TARGETS.map((t) => t.id) as [TargetId, ...TargetId[]]) },
}, async ({ ref, target }) => {
  const r = find(load(), ref);
  if (!r) return text(`No reference matches "${ref}".`);
  const verified = r.rebuilds?.filter((b) => b.passed).sort((a, b) => b.score - a.score)[0];
  const note = verified ? `Verified in the app at similarity ${verified.score.toFixed(3)}.` : "Not yet verified in the app (run Rebuild there to render-compare-repair).";
  return text(`// ${note}\n${compile(target, r.genome, sceneFromGenome(r.genome), r.name)}`);
});

server.registerTool("bag_blend", {
  title: "Blend references",
  description: "Merge 2–4 references with per-dimension weights (layout, colour, type, motion, material), e.g. layout from #3, palette from #7, motion from #12. Returns the blended recreate.md and a React component.",
  inputSchema: {
    refs: z.array(z.object({ ref: z.string(), weights: z.object({ layout: z.number(), colour: z.number(), type: z.number(), motion: z.number(), material: z.number() }).partial().optional() })).min(2).max(4),
    target: z.enum(TARGETS.map((t) => t.id) as [TargetId, ...TargetId[]]).optional(),
  },
}, async ({ refs: picks, target }) => {
  const all = load();
  const inputs = picks.map((p) => {
    const r = find(all, p.ref);
    if (!r) throw new Error(`No reference matches "${p.ref}"`);
    const w = Object.fromEntries(DIMS.map((d) => [d, p.weights?.[d] ?? 1])) as Record<Dim, number>;
    return { genome: r.genome, name: r.name, weights: w };
  });
  const g = blend(inputs);
  const scene = sceneFromGenome(g);
  return text(`${compile("recreate.md", g, scene, "Blend")}\n\n---\n\n${compile(target ?? "react", g, scene, "Blend")}`);
});

server.registerTool("bag_taste_profile", {
  title: "Taste profile",
  description: "The user's design taste as taste.md — learned from what they save, rebuild and reject. Read this before building UI for them.",
  inputSchema: {},
}, async () => {
  const p = tasteProfile(load().map(asRef));
  return text(p ? tasteMd(p) : "The bag is empty — no taste profile yet.");
});

server.registerTool("bag_throw", {
  title: "Throw into the bag",
  description: "Add a reference to the user's bag: a local image/video file path, a URL, or base64 image data (e.g. a screenshot of your own output for review). The desktop app digests it in the background.",
  inputSchema: { path: z.string().optional(), url: z.string().url().optional(), base64: z.string().optional(), name: z.string().optional() },
}, async ({ path: p, url, base64, name }) => {
  fs.mkdirSync(INBOX, { recursive: true });
  const stamp = Date.now();
  if (url) {
    fs.writeFileSync(path.join(INBOX, `${stamp}-link.url`), url);
    return text(`Queued ${url}. The bag will read its live CSS and screenshot it.`);
  }
  if (p) {
    if (!fs.existsSync(p)) return text(`File not found: ${p}`);
    const dest = path.join(INBOX, `${stamp}-${path.basename(p)}`);
    fs.copyFileSync(p, dest);
    return text(`Thrown ${path.basename(p)} into the bag.`);
  }
  if (base64) {
    const dest = path.join(INBOX, `${stamp}-${(name ?? "agent-capture").replace(/[^\w.-]/g, "_")}${/\.\w+$/.test(name ?? "") ? "" : ".png"}`);
    fs.writeFileSync(dest, Buffer.from(base64, "base64"));
    return text(`Thrown ${path.basename(dest)} into the bag.`);
  }
  return text("Give one of: path, url, base64.");
});

server.registerResource("taste", "bag://taste.md", { title: "taste.md", mimeType: "text/markdown" }, async (uri) => {
  const p = tasteProfile(load().map(asRef));
  return { contents: [{ uri: uri.href, text: p ? tasteMd(p) : "empty bag" }] };
});

await server.connect(new StdioServerTransport());
console.error(`1gbagpack MCP ready · snapshot ${FILE}`);
