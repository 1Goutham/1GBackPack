"use client";
import { useSyncExternalStore } from "react";
import { embed } from "./embed";
import { judge, mergeJudgement } from "./llm";
import { decodeImage, rasterToBlob, sampleVideo, sha256, thumbnail } from "./media";
import { buildGenome, type PassName } from "./perception/genome";
import { analyseMarkup } from "./perception/dom";
import { downscale, type Raster } from "./perception/raster";
import { compile } from "./rebuild/compile";
import { sceneFromGenome } from "./rebuild/loop";
import * as store from "./store";
import { DEFAULT_SETTINGS, type DomFacts, type Provenance, type Reference, type Settings } from "./types";
import type { DesktopBridge } from "./desktop";
import type { AiJob } from "./ai-jobs";

export type MascotState = "idle" | "hungry" | "gulp" | "chewing" | "full" | "burp" | "confused" | "sleeping";

interface State {
  ready: boolean;
  refs: Reference[];
  queue: string[];
  current: { id: string; pass: string; progress: number } | null;
  hungry: boolean;
  flash: { kind: "gulp" | "burp" | "confused"; label?: string; until: number } | null;
  paused: boolean;
  online: boolean;
  settings: Settings;
  toast: { text: string; tone: "info" | "error" | "ok"; id: number } | null;
  recording: number | null; // seconds into a screen recording, or null
  aiJobs: Record<string, AiJob>;
}

let state: State = {
  ready: false, refs: [], queue: [], current: null, hungry: false, flash: null, paused: false, online: true,
  settings: DEFAULT_SETTINGS, toast: null, recording: null, aiJobs: {},
};
const listeners = new Set<() => void>();
const set = (patch: Partial<State> | ((s: State) => Partial<State>)) => {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  listeners.forEach((l) => l());
};
export const getState = () => state;
export function useBag<T>(sel: (s: State) => T): T {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => sel(state), () => sel(state));
}

export const desktop = (): DesktopBridge | undefined => (typeof window !== "undefined" ? (window as unknown as { bagpack?: DesktopBridge }).bagpack : undefined);

export function mascotState(s: State): MascotState {
  const now = Date.now();
  if (s.flash && s.flash.until > now) return s.flash.kind;
  if (s.hungry) return "hungry";
  if (!s.online && s.settings.provider === "claude") return "sleeping";
  if (s.paused) return "sleeping";
  if (s.queue.length > 10) return "full";
  if (s.current) return "chewing";
  if (Object.values(s.aiJobs).some((j) => j.phase !== "done" && j.phase !== "error")) return "chewing";
  return "idle";
}

export function toast(text: string, tone: "info" | "error" | "ok" = "info") {
  set({ toast: { text, tone, id: Date.now() } });
}

let booted = false;
export async function boot() {
  if (booted) return;
  booted = true;
  const [refs, settings] = await Promise.all([store.allRefs(), store.loadSettings()]);
  // anything interrupted mid-digest goes back in the queue
  const pending = refs.filter((r) => r.status === "queued" || r.status === "digesting").map((r) => r.id);
  set({ refs, settings, ready: true, queue: pending, online: navigator.onLine });
  window.addEventListener("online", () => set({ online: true }));
  window.addEventListener("offline", () => set({ online: false }));
  const d = desktop();
  d?.onThrow?.(async (p) => {
    if (p.mime === "text/uri-list") { await throwUrl(p.sourceUrl ?? new TextDecoder().decode(p.data)); return; }
    const blob = new Blob([p.data], { type: p.mime });
    await throwBlob(blob, p.name, { via: p.via ?? "drop", capturedAt: Date.now(), sourceUrl: p.sourceUrl });
  });
  d?.onCapture?.(() => window.dispatchEvent(new CustomEvent("bagpack:capture")));
  d?.onPause?.((v) => setPaused(v));
  d?.onOpenRef?.((id, view) => window.dispatchEvent(new CustomEvent("bagpack:open", { detail: { id, view } })));
  d?.onAi?.((id, cancel) => window.dispatchEvent(new CustomEvent(cancel ? "bagpack:ai-cancel" : "bagpack:ai-start", { detail: id })));
  if (d?.mascot) {
    // Mirror the bag's status (and the last few throws) to the floating desktop bag.
    let last = "";
    const thumbs = new Map<string, string>();
    const send = async () => {
      const recent = state.refs.slice(0, 6);
      for (const r of recent) if (r.thumb && !thumbs.has(r.id)) thumbs.set(r.id, await tinyThumb(r.thumb));
      const m = {
        state: mascotState(state), progress: state.current?.progress ?? aiProgress(), queue: state.queue.length,
        chip: state.flash && state.flash.until > Date.now() ? state.flash.label : undefined,
        reduced: state.settings.reducedMotion, paused: state.paused, recording: state.recording,
        pass: state.current?.pass,
        aiReady: state.settings.provider === "claude" ? !!state.settings.claudeKey : state.settings.provider === "ollama",
        recent: recent.map((r) => {
          const ai = r.rebuilds?.filter((b) => b.target === "ai-html").at(-1);
          return {
            id: r.id, name: r.name, status: r.status, progress: r.progress, family: r.genome?.lineage.family.value, conf: r.genome?.lineage.family.confidence, thumb: thumbs.get(r.id),
            job: state.aiJobs[r.id], aiScore: ai?.score, aiPassed: ai?.passed,
          };
        }),
      };
      const key = JSON.stringify({ ...m, progress: Math.round(m.progress * 20), recent: m.recent.map((x) => [x.id, x.status, Math.round(x.progress * 10), !!x.thumb]) });
      if (key !== last) { last = key; d.mascot!(m); }
    };
    listeners.add(() => void send());
    setInterval(() => void send(), 400); // flashes expire on time, not on events
  }
  // PWA share target (phone share sheet): ?url= or ?text= containing a link.
  const q = new URLSearchParams(location.search);
  const shared = q.get("url") || q.get("text")?.match(/https?:\/\/\S+/)?.[0];
  if (shared) { history.replaceState(null, "", location.pathname); throwUrl(shared); }
  syncSnapshot();
  pump();
}

export async function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  set({ settings });
  await store.saveSettings(settings);
}

const uid = () => (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)) as string;

async function upsert(r: Reference) {
  await store.putRef(r);
  set((s) => {
    const i = s.refs.findIndex((x) => x.id === r.id);
    const refs = [...s.refs];
    if (i >= 0) refs[i] = r; else refs.unshift(r);
    return { refs };
  });
}

// ---------------- Throw ----------------
export async function throwFiles(files: FileList | File[], via: Provenance["via"] = "drop") {
  const list = [...files];
  for (const f of list) await throwBlob(f, f.name, { via, capturedAt: Date.now() });
}

export async function throwBlob(blob: Blob, name: string, prov: Provenance) {
  const mime = blob.type || guessMime(name);
  const isVideo = mime.startsWith("video/");
  const isImage = mime.startsWith("image/");
  if (!isVideo && !isImage) { toast(`Can't digest ${name || "that"} yet: images and short videos only.`, "error"); return; }
  const buf = await blob.arrayBuffer();
  const hash = await sha256(buf);
  const dupe = await store.findByHash(hash);
  if (dupe) {
    set({ flash: { kind: "gulp", until: Date.now() + 700 } });
    toast(`Already in the bag: ${dupe.name}. Duplicates are free.`, "info");
    return dupe.id;
  }
  await store.putMedia(hash, blob, mime);
  const ref: Reference = {
    id: uid(), hash, kind: isVideo ? "video" : "image", name: name || (isVideo ? "Screen recording" : "Image"),
    status: "queued", progress: 0, provenance: prov, mime, width: 0, height: 0,
  };
  await upsert(ref);
  set((s) => ({ queue: [...s.queue, ref.id], flash: { kind: "gulp", until: Date.now() + 700 } }));
  pump();
  return ref.id;
}

export async function throwUrl(url: string) {
  try { url = new URL(url.includes("://") ? url : `https://${url}`).toString(); } catch { toast("That doesn't look like a URL.", "error"); return; }
  const ref: Reference = {
    id: uid(), hash: `url:${url}`, kind: "url", name: new URL(url).hostname.replace(/^www\./, ""),
    status: "queued", progress: 0, provenance: { via: "url", sourceUrl: url, capturedAt: Date.now() }, mime: "text/html", width: 0, height: 0,
  };
  const dupe = await store.findByHash(ref.hash);
  if (dupe) { toast(`Already in the bag: ${dupe.name}`, "info"); return dupe.id; }
  await upsert(ref);
  set((s) => ({ queue: [...s.queue, ref.id], flash: { kind: "gulp", until: Date.now() + 700 } }));
  pump();
  return ref.id;
}

const guessMime = (n: string) => {
  const e = n.toLowerCase().split(".").pop();
  return ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" } as Record<string, string>)[e ?? ""] ?? "";
};

// ---------------- Digest ----------------
let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (state.queue.length && !state.paused) {
      const id = state.queue[0];
      try { await digest(id); }
      catch (e) {
        const r = await store.getRef(id);
        if (r) await upsert({ ...r, status: "failed", error: (e as Error).message });
        set({ flash: { kind: "confused", label: "needs a hint", until: Date.now() + 2600 } });
        toast(`Digest failed: ${(e as Error).message}`, "error");
      }
      set((s) => ({ queue: s.queue.filter((q) => q !== id), current: null }));
    }
  } finally { pumping = false; }
}

/** Overall AI-rebuild progress (0..1) for the bag's fill level while no digest is running. */
function aiProgress() {
  const j = Object.values(state.aiJobs).find((x) => x.phase !== "done" && x.phase !== "error" && x.phase !== "queued");
  if (!j) return 0;
  const step = { thinking: 0.15, writing: 0.5, rendering: 0.8, scoring: 0.95 }[j.phase as "thinking"] ?? 0;
  return Math.min(1, (j.round + step) / Math.max(1, j.rounds));
}

export function setAiJob(id: string, job: AiJob | null) {
  set((s) => {
    const aiJobs = { ...s.aiJobs };
    if (job) aiJobs[id] = job; else delete aiJobs[id];
    const patch: Partial<State> = { aiJobs };
    if (job?.phase === "done") patch.flash = { kind: "burp", label: `${job.passed ? "Rebuilt ✓" : "Rebuilt"} ${job.score?.toFixed(2)}`, until: Date.now() + 4000 };
    if (job?.phase === "error") patch.flash = { kind: "confused", label: "rebuild failed", until: Date.now() + 3000 };
    return patch;
  });
}

export function setRecording(s: number | null) { if (state.recording !== s) set({ recording: s }); }

async function tinyThumb(b: Blob) {
  const bmp = await createImageBitmap(b);
  const w = 112, h = Math.round((bmp.height / bmp.width) * w);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  c.getContext("2d")!.drawImage(bmp, 0, 0, w, h); bmp.close();
  return c.toDataURL("image/webp", 0.7);
}

export function setPaused(paused: boolean) { set({ paused }); if (!paused) pump(); }

const PASS_LABEL: Record<PassName | "model" | "embed" | "decode" | "fetch", string> = {
  decode: "decoding", fetch: "fetching page", colour: "colour", structure: "structure", type: "typography",
  material: "material", motion: "motion", lineage: "lineage", stack: "stack", model: "model judgement", embed: "embedding",
};

async function digest(id: string) {
  let r = await store.getRef(id);
  if (!r) return;
  const progress = async (pass: keyof typeof PASS_LABEL, f: number) => {
    set({ current: { id, pass: PASS_LABEL[pass], progress: f } });
    r = { ...r!, status: "digesting", progress: f, passLabel: PASS_LABEL[pass] };
    set((s) => ({ refs: s.refs.map((x) => (x.id === id ? r! : x)) }));
  };
  await progress("decode", 0.02);

  let still: Raster, frames, durationMs = 0, dom: DomFacts | undefined, thumbBlob: Blob;
  if (r.kind === "url") {
    await progress("fetch", 0.03);
    const got = await fetchUrl(r.provenance.sourceUrl!);
    dom = got.dom;
    still = got.raster;
    r.width = got.width; r.height = got.height;
    r.dom = dom;
    r.name = dom.title?.slice(0, 80) || r.name;
    r.provenance.title = dom.title;
    if (got.blob) {
      const h = await sha256(await got.blob.arrayBuffer());
      await store.putMedia(h, got.blob, got.blob.type);
      r.hash = `url:${r.provenance.sourceUrl}`;
      r.mime = got.blob.type;
      (r as Reference & { mediaHash?: string }).tags = [...(r.tags ?? []), `media:${h}`];
    }
    thumbBlob = await rasterToBlob(downscale(still, 520));
  } else {
    const media = await store.getMedia(r.hash);
    if (!media) throw new Error("media missing from the local store");
    if (r.kind === "video") {
      const v = await sampleVideo(media.blob, (f) => progress("decode", 0.02 + f * 0.25));
      still = v.poster; frames = v.frames; durationMs = v.durationMs;
      r.width = v.width; r.height = v.height;
      thumbBlob = await rasterToBlob(downscale(still, 520));
    } else {
      const img = await decodeImage(media.blob, 1440);
      still = img.raster; r.width = img.width; r.height = img.height;
      thumbBlob = await thumbnail(media.blob);
    }
  }

  const base = r.kind === "video" ? 0.28 : 0.05;
  let genome = await buildGenome(still, {
    frames, durationMs, dom,
    onProgress: (pass, f) => progress(pass, base + f * (0.85 - base)),
  });

  if (state.settings.provider !== "none") {
    await progress("model", 0.88);
    try {
      const res = await judge(thumbBlob, genome, state.settings);
      if (res) genome = mergeJudgement(genome, res.j, state.settings.provider, res.model);
    } catch (e) {
      toast(`Model pass skipped (${(e as Error).message.slice(0, 120)}). Measured genome kept.`, "error");
    }
  }
  await progress("embed", 0.95);
  const lowConf = genome.lineage.family.confidence < 0.3 && genome.colour.confidence < 0.6;
  await upsert({
    ...r, status: "ready", progress: 1, passLabel: undefined, error: undefined,
    thumb: thumbBlob, genome, genomeHistory: [...(r.genomeHistory ?? [])],
    embeddings: embed(genome),
  });
  set({ flash: lowConf
    ? { kind: "confused", label: "low confidence — add a hint", until: Date.now() + 2600 }
    : { kind: "burp", label: `${genome.lineage.family.value}${genome.stack[0] && genome.stack[0].confidence >= 0.4 ? ` · ${genome.stack[0].name} ${genome.stack[0].confidence}` : ""}`, until: Date.now() + 3200 } });
  syncSnapshot();
}

async function fetchUrl(url: string): Promise<{ dom: DomFacts; raster: Raster; width: number; height: number; blob?: Blob }> {
  const d = desktop();
  if (d?.captureUrl) {
    // Desktop: real Chromium render + computed CSS from the live DOM.
    const cap = await d.captureUrl(url);
    const blob = new Blob([cap.png], { type: "image/png" });
    const img = await decodeImage(blob, 1440);
    return { dom: analyseMarkup(url, cap.html, cap.css, { fonts: cap.fonts }), raster: img.raster, width: img.width, height: img.height, blob };
  }
  const res = await fetch(`/api/inspect?url=${encodeURIComponent(url)}`);
  if (!res.ok) throw new Error((await res.json().catch(() => ({ error: `inspect ${res.status}` }))).error);
  const data = (await res.json()) as { dom: DomFacts; image?: string; imageType?: string };
  if (data.image) {
    const bin = Uint8Array.from(atob(data.image), (c) => c.charCodeAt(0));
    const blob = new Blob([bin], { type: data.imageType ?? "image/png" });
    const img = await decodeImage(blob, 1440);
    return { dom: data.dom, raster: img.raster, width: img.width, height: img.height, blob };
  }
  // No preview image: synthesise a flat canvas from the page's own colours so passes still run.
  const raster = swatchRaster(data.dom);
  return { dom: data.dom, raster, width: 1440, height: 900 };
}

function swatchRaster(dom: DomFacts): Raster {
  const w = 360, h = 225, data = new Uint8ClampedArray(w * h * 4);
  const cols = dom.colors.length ? dom.colors.map((c) => c.value) : ["#ffffff", "#111111"];
  const toRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const bg = toRgb(dom.themeColor && /^#/.test(dom.themeColor) ? dom.themeColor : cols[0]);
  for (let p = 0; p < data.length; p += 4) { data[p] = bg[0]; data[p + 1] = bg[1]; data[p + 2] = bg[2]; data[p + 3] = 255; }
  cols.slice(1, 6).forEach((c, i) => {
    const rgb = toRgb(c);
    for (let y = 150; y < 190; y++) for (let x = 20 + i * 66; x < 70 + i * 66; x++) { const p = (y * w + x) * 4; data[p] = rgb[0]; data[p + 1] = rgb[1]; data[p + 2] = rgb[2]; }
  });
  return { w, h, data };
}

export async function redigest(id: string) {
  const r = await store.getRef(id);
  if (!r) return;
  await upsert({ ...r, status: "queued", progress: 0, genomeHistory: r.genome ? [...(r.genomeHistory ?? []), r.genome].slice(-5) : r.genomeHistory });
  set((s) => ({ queue: [...s.queue, id] }));
  pump();
}

export async function removeRef(id: string) {
  await store.deleteRef(id);
  set((s) => ({ refs: s.refs.filter((r) => r.id !== id) }));
  syncSnapshot();
}

export async function patchRef(id: string, patch: Partial<Reference>) {
  const r = await store.getRef(id);
  if (!r) return;
  await upsert({ ...r, ...patch });
  syncSnapshot();
}

export async function addBlendRef(ref: Reference) {
  await upsert(ref);
  syncSnapshot();
}

export function setHungry(h: boolean) { if (state.hungry !== h) set({ hungry: h }); }

/** Agent snapshot: everything the MCP server needs, no media. Desktop mirrors it to disk. */
export function snapshot() {
  return {
    format: "1gbagpack/bag@1",
    exportedAt: new Date().toISOString(),
    references: state.refs.filter((r) => r.genome).map((r, i) => ({
      id: r.id, n: state.refs.length - i, name: r.name, kind: r.kind, provenance: r.provenance, rating: r.rating ?? 0,
      tags: r.tags ?? [], rebuilds: r.rebuilds ?? [], genome: r.genome, embeddings: r.embeddings,
      compiled: {
        "recreate.md": compile("recreate.md", r.genome!, sceneFromGenome(r.genome!), r.name),
        "tokens.json": compile("tokens.json", r.genome!, sceneFromGenome(r.genome!), r.name),
      },
    })),
  };
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;
export function syncSnapshot() {
  const d = desktop();
  if (!d?.syncSnapshot) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => d.syncSnapshot!(JSON.stringify(snapshot())), 600);
}

export async function mediaUrlFor(r: Reference): Promise<string | null> {
  const hash = r.kind === "url" ? r.tags?.find((t) => t.startsWith("media:"))?.slice(6) : r.hash;
  if (!hash) return null;
  const m = await store.getMedia(hash);
  return m ? URL.createObjectURL(m.blob) : null;
}

export async function rasterFor(r: Reference, maxW = 1440): Promise<Raster | null> {
  const hash = r.kind === "url" ? r.tags?.find((t) => t.startsWith("media:"))?.slice(6) : r.hash;
  if (r.kind === "video" || (r.kind === "url" && !hash) || r.kind === "blend") {
    if (!r.thumb) return null;
    return (await decodeImage(r.thumb, maxW)).raster;
  }
  const m = hash ? await store.getMedia(hash) : null;
  if (!m) return r.thumb ? (await decodeImage(r.thumb, maxW)).raster : null;
  return (await decodeImage(m.blob, maxW)).raster;
}
