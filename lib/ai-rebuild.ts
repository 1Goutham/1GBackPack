"use client";
// AI rebuild: a model writes a real HTML/CSS page from the reference + its measured genome,
// we render it (real browser on desktop, DOM rasterisation on web), score it against the source
// with the same metrics as the skeleton loop, and feed the scores + render back for repair.
// The best-scoring version is kept; nothing regresses.
import Anthropic from "@anthropic-ai/sdk";
import type { BetaContentBlock, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { domToCanvas } from "modern-screenshot";
import { colourName, fmtOklch, hexToOklch, rgbToHex } from "./color";
import type { DesktopBridge } from "./desktop";
import { blobToBase64, decodeImage } from "./media";
import { downscale, meanColor, type Raster } from "./perception/raster";
import { primaryEasing } from "./rebuild/compile";
import { compare, type Score } from "./rebuild/score";
import type { Genome, Settings } from "./types";

export interface AiIteration {
  i: number;
  html: string;
  note: string;
  score: number; ssim: number; palette: number; layout: number;
  render: Raster;
  ms: number;
}
export interface AiUsage { input: number; output: number; cacheRead: number; cacheWrite: number }
export interface AiProgress {
  phase: "thinking" | "writing" | "rendering" | "scoring" | "done" | "error";
  iteration: number;
  thinking?: string;
  partialHtml?: string;
  message?: string;
}

const desktop = () => (typeof window !== "undefined" ? (window as unknown as { bagpack?: DesktopBridge }).bagpack : undefined);

// ---------------------------------------------------------------- prompts
const SYSTEM = `You are the rebuild engine of 1GBagpack, a design-intelligence tool. You turn a visual reference into a faithful, production-quality HTML/CSS recreation ("a study").

Output rules — follow exactly:
- Reply with ONE fenced \`\`\`html block containing a complete document, and nothing after it. Before the block, one line starting "FIX:" saying in under 20 words what this version does or changes.
- Fixed canvas: <body> is exactly the given width × height in CSS px, margin 0, overflow hidden. Lay out in absolute px against that canvas or with flex/grid — whatever reproduces the reference most precisely.
- No JavaScript at all (no <script>, no on* attributes). Motion only with CSS @keyframes/transitions.
- Base styles must be the FINAL settled state; entrance animations use @keyframes that animate FROM an offset state (so with animations disabled the page shows the finished layout).
- Fonts: Google Fonts <link> tags are allowed. Choose the closest family to what you see; the measured hints below help.
- Read and reproduce all visible text verbatim (headlines, labels, buttons, captions), matching size, weight, tracking, line breaks and alignment.
- Photos / illustrations: use <img src="crop:N"> for the supplied crops (object-fit: cover, exact position/size). For anything else non-reproducible use CSS (gradients, shapes, SVG inline) — never external image URLs.
- Use the measured colours exactly (hex). Match spacing, corner radii, borders, shadows, blur and gradients precisely. Precision beats creativity.
- Keep it self-contained and semantic (header/nav/main/section/button), accessible contrast where the source has it.`;

function genomeBrief(g: Genome, W: number, H: number, crops: { id: number; x: number; y: number; w: number; h: number }[]) {
  const px = (v: number, axis: "x" | "y") => Math.round(v * (axis === "x" ? W : H));
  const e = primaryEasing(g);
  const boxes = g.structure.layout
    .filter((b) => b.w * b.h > 0.0015)
    .slice(0, 60)
    .map((b) => `${b.kind} @(${px(b.x, "x")},${px(b.y, "y")}) ${px(b.w, "x")}×${px(b.h, "y")} ${b.fill}${b.radius ? ` r${Math.round(b.radius * W)}` : ""}${b.lines ? ` ${b.lines} line${b.lines > 1 ? "s" : ""}` : ""}${b.border ? ` border ${b.border}` : ""}${b.radial ? ` radial ${b.radial[0]}→${b.radial[1]}` : ""}${b.shadow ? ` hard-shadow ${b.shadow}` : ""}`);
  return `Canvas: ${W} × ${H} CSS px.

MEASURED GENOME (deterministic measurements from pixels — trust the numbers):
Style: ${g.lineage.family.value} (${g.lineage.family.confidence}) · techniques: ${g.techniques.join(", ")}
Colour roles: ${Object.entries(g.colour.roles).filter(([, h]) => h).map(([k, h]) => `${k} ${h} (${colourName(h!)}, ${fmtOklch(hexToOklch(h!))})`).join("; ")}
Palette by area: ${g.colour.palette.slice(0, 10).map((s) => `${s.hex} ${(s.weight * 100).toFixed(1)}%`).join(", ")}
${g.colour.gradient ? `Background gradient ${g.colour.gradient.angle}deg ${g.colour.gradient.from} → ${g.colour.gradient.to}` : "Background is flat."}
Grid: ${g.structure.columns.value} columns, margin ${px(g.structure.margin, "x")}px, gutter ${px(g.structure.gutter, "x")}px, base unit ${g.structure.baseUnit.value}px, spacing scale ${g.structure.spacingScale.join("/")}(@1440w), corner radius ≈${Math.round((g.structure.radius.value * W) / 1440)}px
Type: ${g.type.classification.value}; display font guess ${g.type.display.value}, body ${g.type.body.value}; scale ratio ${g.type.scaleRatio.value}; weights ${g.type.weights.value}
Material: ${g.material.effects.map((x) => `${x.name} ${x.confidence}`).join(", ") || "flat"}
Motion: ${g.motion?.curves.filter((c) => c.property !== "cut").slice(0, 4).map((c) => `${c.property} ${c.direction} ${c.easing} ${c.duration_ms}ms stagger ${c.stagger_ms}ms`).join("; ") || `none measured — use cubic-bezier(${e.bezier.join(",")}) ${e.duration}ms with ${e.stagger}ms stagger for a subtle entrance`}
Measured boxes (kind @(x,y) w×h fill …), px on the canvas:
${boxes.join("\n")}
${crops.length ? `\nPHOTO CROPS available (use <img src="crop:N">, positioned exactly):\n${crops.map((c) => `crop:${c.id} → @(${c.x},${c.y}) ${c.w}×${c.h}`).join("\n")}` : ""}`;
}

function feedback(s: Score, W: number, H: number, src: Raster, out: Raster) {
  // Name the worst regions in plain words with the colour the source has there vs. the rebuild.
  const R = 4;
  const agg = new Float32Array(R * R), cnt = new Float32Array(R * R);
  for (let ty = 0; ty < s.th; ty++)
    for (let tx = 0; tx < s.tw; tx++) {
      const k = Math.min(R - 1, Math.floor((ty / s.th) * R)) * R + Math.min(R - 1, Math.floor((tx / s.tw) * R));
      agg[k] += s.tiles[ty * s.tw + tx]; cnt[k]++;
    }
  const vrow = ["top", "upper-middle", "lower-middle", "bottom"], hcol = ["left", "centre-left", "centre-right", "right"];
  const worst = [...agg].map((v, k) => ({ k, v: v / (cnt[k] || 1) })).sort((a, b) => b.v - a.v).slice(0, 4);
  const regions = worst.map(({ k, v }) => {
    const rx = k % R, ry = Math.floor(k / R);
    const x0 = (rx / R) * W, y0 = (ry / R) * H, x1 = ((rx + 1) / R) * W, y1 = ((ry + 1) / R) * H;
    const sc = rgbToHex(meanColor(src, (x0 / W) * src.w, (y0 / H) * src.h, (x1 / W) * src.w, (y1 / H) * src.h));
    const oc = rgbToHex(meanColor(out, (x0 / W) * out.w, (y0 / H) * out.h, (x1 / W) * out.w, (y1 / H) * out.h));
    return `- ${vrow[ry]} ${hcol[rx]} (x ${Math.round(x0)}–${Math.round(x1)}, y ${Math.round(y0)}–${Math.round(y1)}px): error ${(v * 100).toFixed(1)}; source average ${sc}, yours ${oc}`;
  });
  return `SCORES of your last version (rendered in a real browser, compared with the reference):
- overall ${s.total.toFixed(3)} (target ≥ 0.85) · structural similarity (SSIM) ${s.ssim.toFixed(3)} · layout overlap ${s.layout.toFixed(3)} · palette ΔE ${s.paletteDE.toFixed(2)} (lower is better, ≤3 is great)
Largest differences:
${regions.join("\n")}

The image attached here is YOUR RENDER; the reference is the image in the first message. Compare them carefully: positions, sizes, text wrapping, font size/weight, spacing, colours, radii, missing or extra elements. Fix the biggest mismatches first (layout > typography > colour > details). Return the complete revised document.`;
}

// ---------------------------------------------------------------- html helpers
export function extractHtml(text: string): { html: string; note: string; complete: boolean } {
  const note = text.match(/FIX:\s*(.+)/)?.[1]?.trim() ?? "";
  const start = text.search(/```html/i);
  if (start < 0) {
    const doc = text.search(/<!doctype html|<html/i);
    return doc >= 0 ? { html: text.slice(doc), note, complete: /<\/html>/i.test(text) } : { html: "", note, complete: false };
  }
  const body = text.slice(start + 7);
  const end = body.indexOf("```");
  return { html: (end >= 0 ? body.slice(0, end) : body).trim(), note, complete: end >= 0 };
}

/** Strip anything executable or remote-loading except fonts; swap crop:N for data URLs. */
export function sanitize(html: string, crops: Map<number, string>) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, iframe, object, embed, base, form, meta[http-equiv]").forEach((n) => n.remove());
  doc.querySelectorAll("link").forEach((l) => { if (!/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(l.getAttribute("href") ?? "")) l.remove(); });
  doc.querySelectorAll("*").forEach((el) => {
    for (const a of [...el.attributes]) {
      if (/^on/i.test(a.name) || /javascript:/i.test(a.value)) el.removeAttribute(a.name);
    }
    if (el.tagName === "IMG") {
      const src = el.getAttribute("src") ?? "";
      const m = src.match(/^crop:(\d+)/);
      if (m && crops.has(+m[1])) el.setAttribute("src", crops.get(+m[1])!);
      else if (!src.startsWith("data:")) el.removeAttribute("src");
    }
  });
  return "<!doctype html>\n" + doc.documentElement.outerHTML;
}

const FREEZE = "<style data-bagpack-freeze>*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}</style>";

/** Render HTML to pixels at W×H. Desktop: real Chromium capture. Web: DOM rasterisation. */
export async function renderHtml(html: string, W: number, H: number): Promise<Raster> {
  const frozen = html.replace(/<\/head>/i, `${FREEZE}</head>`);
  const d = desktop();
  if (d?.renderHtml) {
    const png = await d.renderHtml(frozen, W, H);
    return (await decodeImage(new Blob([png], { type: "image/png" }), W)).raster;
  }
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-same-origin"); // no scripts can run
  iframe.style.cssText = `position:fixed;left:-20000px;top:0;width:${W}px;height:${H}px;border:0;visibility:hidden`;
  document.body.appendChild(iframe);
  try {
    await new Promise<void>((res) => { iframe.onload = () => res(); iframe.srcdoc = frozen; setTimeout(res, 6000); });
    const doc = iframe.contentDocument!;
    await Promise.race([doc.fonts?.ready, new Promise((r) => setTimeout(r, 2500))]);
    await new Promise((r) => setTimeout(r, 150));
    const canvas = await domToCanvas(doc.documentElement, { width: W, height: H, scale: 1, backgroundColor: getComputedStyle(doc.body).backgroundColor || "#ffffff" });
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    return { w: canvas.width, h: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
  } finally {
    iframe.remove();
  }
}

async function rasterToJpegB64(r: Raster, maxW = 1280) {
  const s = downscale(r, maxW);
  const c = document.createElement("canvas");
  c.width = s.w; c.height = s.h;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(s.data), s.w, s.h), 0, 0);
  const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), "image/jpeg", 0.88));
  return blobToBase64(blob);
}

function cropDataUrl(r: Raster, x: number, y: number, w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const tmp = document.createElement("canvas");
  tmp.width = r.w; tmp.height = r.h;
  tmp.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0);
  c.getContext("2d")!.drawImage(tmp, x, y, w, h, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.86);
}

// ---------------------------------------------------------------- model calls
type Turn = { role: "user" | "assistant"; content: BetaMessageParam["content"] };

async function callClaude(s: Settings, history: Turn[], effort: "medium" | "high", onThinking: (t: string) => void, onText: (t: string) => void, signal: AbortSignal) {
  const client = new Anthropic({ apiKey: s.claudeKey, dangerouslyAllowBrowser: true, baseURL: s.claudeBaseUrl || undefined });
  const stream = client.beta.messages.stream({
    model: s.claudeModel || "claude-opus-5-5",
    max_tokens: 48000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    cache_control: { type: "ephemeral" }, // caches the reference image + genome across repair turns
    thinking: { type: "adaptive", display: "summarized" },
    output_config: { effort },
    system: SYSTEM,
    messages: history as BetaMessageParam[],
  }, { signal });
  stream.on("thinking", (_d, snap) => onThinking(snap));
  stream.on("text", (_d, snap) => onText(snap));
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("The model declined this reference.");
  const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const u = msg.usage as unknown as { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  return {
    text,
    content: msg.content as BetaContentBlock[],
    usage: { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
  };
}

async function callOllama(s: Settings, history: Turn[], onText: (t: string) => void, signal: AbortSignal) {
  // Ollama: flatten our turns into its chat format (text + base64 images per message).
  const messages = [{ role: "system", content: SYSTEM }, ...history.map((t) => {
    const parts = typeof t.content === "string" ? [{ type: "text", text: t.content }] : (t.content as { type: string; text?: string; source?: { data: string } }[]);
    return { role: t.role, content: parts.filter((p) => p.type === "text").map((p) => p.text).join("\n"), images: parts.filter((p) => p.type === "image").map((p) => p.source!.data) };
  })];
  const res = await fetch(`${s.ollamaUrl.replace(/\/$/, "")}/api/chat`, { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ model: s.ollamaModel, stream: true, options: { temperature: 0.2, num_ctx: 32768 }, messages }) });
  if (!res.ok || !res.body) throw new Error(`Ollama ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = "", buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const j = JSON.parse(line);
      if (j.message?.content) { text += j.message.content; onText(text); }
    }
  }
  return { text, content: [{ type: "text", text }] as unknown as BetaContentBlock[], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
}

// ---------------------------------------------------------------- the loop
export async function aiRebuild(opts: {
  src: Raster; genome: Genome; settings: Settings; iterations: number; threshold: number; reusePhotos: boolean;
  signal: AbortSignal;
  onProgress: (p: AiProgress) => void;
  onIteration: (it: AiIteration, usage: AiUsage) => void;
}): Promise<{ best: AiIteration | null; all: AiIteration[]; usage: AiUsage }> {
  const { src, genome: g, settings } = opts;
  if (settings.provider === "none") throw new Error("Pick a model in Settings: your Claude key, or local Ollama.");
  if (settings.provider === "claude" && !settings.claudeKey) throw new Error("Add your Anthropic API key in Settings.");
  // Design canvas: the reference's own size in CSS px, capped at 1440 wide.
  const W = Math.min(1440, src.w), H = Math.round(W / (src.w / src.h));
  const ref = src.w === W ? src : downscale(src, W);

  // Photo crops from the measured media boxes (reuse source imagery in the study).
  const crops = new Map<number, string>();
  const cropMeta: { id: number; x: number; y: number; w: number; h: number }[] = [];
  if (opts.reusePhotos) {
    g.structure.layout.filter((b) => b.kind === "media" && b.w * b.h > 0.01 && !b.radial).slice(0, 8).forEach((b, i) => {
      const m = { id: i + 1, x: Math.round(b.x * W), y: Math.round(b.y * H), w: Math.round(b.w * W), h: Math.round(b.h * H) };
      cropMeta.push(m);
      crops.set(m.id, cropDataUrl(ref, m.x, m.y, m.w, m.h));
    });
  }

  const refB64 = await rasterToJpegB64(ref);
  const history: Turn[] = [{
    role: "user",
    content: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: refB64 } },
      { type: "text", text: `${genomeBrief(g, W, H, cropMeta)}\n\nRecreate the reference above as a single HTML document on a ${W}×${H} canvas.` },
    ],
  }];
  const usage: AiUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const all: AiIteration[] = [];
  let best: AiIteration | null = null;

  for (let i = 0; i < opts.iterations; i++) {
    if (opts.signal.aborted) break;
    const t0 = Date.now();
    opts.onProgress({ phase: "thinking", iteration: i });
    let lastPush = 0;
    const onText = (snap: string) => {
      const now = Date.now();
      if (now - lastPush < 350) return;
      lastPush = now;
      const { html } = extractHtml(snap);
      opts.onProgress({ phase: "writing", iteration: i, partialHtml: html ? sanitize(html, crops) : undefined, message: snap.match(/FIX:\s*(.+)/)?.[1] });
    };
    const onThinking = (snap: string) => opts.onProgress({ phase: "thinking", iteration: i, thinking: snap.slice(-600) });
    const res = settings.provider === "claude"
      ? await callClaude(settings, history, i === 0 ? "high" : "medium", onThinking, onText, opts.signal)
      : await callOllama(settings, history, onText, opts.signal);
    usage.input += res.usage.input; usage.output += res.usage.output; usage.cacheRead += res.usage.cacheRead; usage.cacheWrite += res.usage.cacheWrite;
    history.push({ role: "assistant", content: res.content as unknown as BetaMessageParam["content"] });

    const { html: raw, note } = extractHtml(res.text);
    if (!raw) throw new Error("The model didn't return an HTML document.");
    const html = sanitize(raw, crops);
    opts.onProgress({ phase: "rendering", iteration: i, partialHtml: html });
    const render = await renderHtml(html, W, H);
    opts.onProgress({ phase: "scoring", iteration: i });
    const score = compare(ref, render, g.colour.roles.bg);
    const it: AiIteration = { i, html, note: note || (i === 0 ? "first build" : "revision"), score: +score.total.toFixed(3), ssim: +score.ssim.toFixed(3), palette: +score.paletteDE.toFixed(2), layout: +score.layout.toFixed(3), render, ms: Date.now() - t0 };
    all.push(it);
    if (!best || it.score > best.score) best = it;
    opts.onIteration(it, { ...usage });
    if (it.score >= opts.threshold || i === opts.iterations - 1) break;

    // Feed back the render and the metric diagnosis for the next turn.
    history.push({
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: await rasterToJpegB64(render) } },
        { type: "text", text: feedback(score, W, H, ref, render) },
      ],
    });
  }
  opts.onProgress({ phase: "done", iteration: all.length });
  return { best, all, usage };
}

/** One extra call: convert the verified HTML into a React + Tailwind component. */
export async function toReactTailwind(html: string, settings: Settings, name: string, onText: (t: string) => void, signal: AbortSignal) {
  const prompt = `Convert this verified HTML/CSS study into a single React component file (TypeScript, Tailwind CSS v4 utility classes, framer-motion for the entrance motion using the same easing/durations). Keep the visual output pixel-identical; use arbitrary values (e.g. text-[56px], bg-[#0b0d14]) where needed. Keep <img> data URLs as they are. Component name: ${name}. Reply with one \`\`\`tsx block only.\n\n\`\`\`html\n${html.replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, (m) => (m.length > 200 ? "data:image/jpeg;base64,…(photo crop)" : m))}\n\`\`\``;
  const history: Turn[] = [{ role: "user", content: prompt }];
  const res = settings.provider === "claude"
    ? await callClaude(settings, history, "medium", () => {}, onText, signal)
    : await callOllama(settings, history, onText, signal);
  const m = res.text.match(/```(?:tsx|jsx|typescript)?\n([\s\S]*?)```/);
  return m ? m[1] : res.text;
}

/** Rough cost for Claude Opus 5.5 list prices ($4 in / $20 out per MTok; cache read 0.1×, write 1.25×). */
export function estimateCost(u: AiUsage, model: string) {
  if (!/opus-5-5/.test(model)) return null;
  return (u.input * 4 + u.output * 20 + u.cacheRead * 0.4 + u.cacheWrite * 5) / 1e6;
}
