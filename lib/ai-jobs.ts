"use client";
// Background AI rebuilds — what the floating bag's one-click "Rebuild" runs. Jobs run one at a
// time in the hidden worker; progress is mirrored to the bag, results are stored per reference
// (the Rebuild studio opens them), and the desktop shows a notification when one finishes.
import { aiRebuild, type AiUsage } from "./ai-rebuild";
import { desktop, getState, patchRef, rasterFor, setAiJob, toast } from "./bag";
import { kvGet, kvSet } from "./store";
import type { Reference, Settings } from "./types";

export interface SavedAi {
  at: number;
  best: { html: string; score: number; ssim: number; palette: number; layout: number; note: string };
  iterations: { i: number; score: number; note: string }[];
  usage: AiUsage; model: string; w: number; h: number;
}
export interface AiJob {
  phase: "queued" | "thinking" | "writing" | "rendering" | "scoring" | "done" | "error";
  round: number; rounds: number; score?: number; passed?: boolean; error?: string; cost?: number;
}

export const loadAi = (id: string) => kvGet<SavedAi>(`ai:${id}`);

/** Store a finished run so the studio, the bag and exports all see the same result. */
export async function persistAi(r: Reference, res: Awaited<ReturnType<typeof aiRebuild>>, s: Settings, w: number, h: number) {
  if (!res.best) return null;
  const b = res.best;
  const saved: SavedAi = {
    at: Date.now(),
    best: { html: b.html, score: b.score, ssim: b.ssim, palette: b.palette, layout: b.layout, note: b.note },
    iterations: res.all.map((x) => ({ i: x.i, score: x.score, note: x.note })),
    usage: res.usage, model: s.provider === "claude" ? s.claudeModel : s.ollamaModel, w, h,
  };
  await kvSet(`ai:${r.id}`, saved);
  const cur = getState().refs.find((x) => x.id === r.id);
  await patchRef(r.id, {
    rebuilds: [...(cur?.rebuilds ?? []), {
      at: Date.now(), target: "ai-html", score: b.score, passed: b.score >= s.threshold,
      iterations: res.all.map((x) => ({ i: x.i, score: x.score, ssim: x.ssim, palette: x.palette, layout: x.layout, action: x.note, boxes: 0 })),
    }].slice(-20),
  });
  return saved;
}

export function aiReady(s: Settings) {
  return s.provider === "claude" ? !!s.claudeKey : s.provider === "ollama";
}

const queue: string[] = [];
let running = false;
const controllers = new Map<string, AbortController>();

export function startAiJob(id: string) {
  const s = getState().settings;
  if (!aiReady(s)) {
    toast("AI rebuild needs your Anthropic key or Ollama — set it in Settings.", "error");
    desktop()?.notify?.("AI rebuild needs a model", "Open the bag → Settings and add your Anthropic key (or Ollama).", id);
    return;
  }
  const job = getState().aiJobs[id];
  if (job && job.phase !== "done" && job.phase !== "error") return; // already queued/running
  setAiJob(id, { phase: "queued", round: 0, rounds: s.aiRounds });
  queue.push(id);
  void pump();
}

export function cancelAiJob(id: string) {
  const i = queue.indexOf(id);
  if (i >= 0) { queue.splice(i, 1); setAiJob(id, null); }
  controllers.get(id)?.abort();
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      await runOne(id);
    }
  } finally { running = false; }
}

async function runOne(id: string) {
  const r = getState().refs.find((x) => x.id === id);
  const s = getState().settings;
  if (!r?.genome) { setAiJob(id, { phase: "error", round: 0, rounds: s.aiRounds, error: "not digested yet" }); return; }
  const src = await rasterFor(r, 1440);
  if (!src) { setAiJob(id, { phase: "error", round: 0, rounds: s.aiRounds, error: "source image missing" }); return; }
  const W = Math.min(1440, src.w), H = Math.round(W / (src.w / src.h));
  const ac = new AbortController();
  controllers.set(id, ac);
  let best = 0;
  try {
    const res = await aiRebuild({
      src, genome: r.genome, settings: s, iterations: s.aiRounds, threshold: s.threshold, reusePhotos: true, signal: ac.signal,
      onProgress: (p) => { if (p.phase !== "done" && p.phase !== "error") setAiJob(id, { phase: p.phase, round: p.iteration, rounds: s.aiRounds, score: best || undefined }); },
      onIteration: (it) => { best = Math.max(best, it.score); setAiJob(id, { phase: "scoring", round: it.i, rounds: s.aiRounds, score: best }); },
    });
    if (ac.signal.aborted) { setAiJob(id, null); return; }
    const saved = await persistAi(r, res, s, W, H);
    const score = saved?.best.score ?? 0;
    const passed = score >= s.threshold;
    setAiJob(id, { phase: "done", round: res.all.length, rounds: s.aiRounds, score, passed });
    window.dispatchEvent(new CustomEvent("bagpack:ai-done", { detail: id }));
    desktop()?.notify?.(passed ? `Rebuilt ✓ ${score.toFixed(2)}` : `Rebuilt · best ${score.toFixed(2)}`, `${r.name} — click to open the side-by-side.`, id);
  } catch (e) {
    if (ac.signal.aborted) { setAiJob(id, null); return; }
    const msg = (e as Error).message;
    setAiJob(id, { phase: "error", round: 0, rounds: s.aiRounds, error: msg.slice(0, 140) });
    desktop()?.notify?.("AI rebuild failed", `${r.name}: ${msg.slice(0, 120)}`, id);
  } finally {
    controllers.delete(id);
  }
}
