import { rgbToHex } from "../color";
import { downscale, meanColor, type Raster } from "../perception/raster";
import { structurePass } from "../perception/structure";
import type { Box, Genome, RebuildIteration } from "../types";
import { renderScene, type Scene } from "./render";
import { compare, type Score } from "./score";

export const sceneFromGenome = (g: Genome): Scene => ({
  bg: g.colour.roles.bg,
  gradient: g.colour.gradient,
  boxes: g.structure.layout.map((b) => ({ ...b })),
  aspect: g.structure.aspect,
});

export interface LoopStep { iteration: RebuildIteration; scene: Scene; render: Raster; score: Score }

/**
 * Render → compare → repair until the rebuild scores above `threshold` or the budget runs out.
 * Each repair targets the weakest metric: palette → recolour boxes from measured colour;
 * layout/structure → re-run the structure pass on the worst-scoring region and splice in what it
 * finds; media → subdivide photo regions. Every iteration is kept for the studio timeline.
 */
export async function verifyLoop(src: Raster, start: Scene, opts: { threshold: number; budget: number; onStep?: (s: LoopStep) => void | Promise<void> }) {
  const W = 160;
  const srcMid = downscale(src, 480);
  const evaluate = (sc: Scene) => { const render = renderScene(sc, W); return { render, score: compare(src, render, sc.bg) }; };
  let scene: Scene = { ...start, boxes: start.boxes.map((b) => ({ ...b })) };
  let cur = evaluate(scene);
  const steps: LoopStep[] = [];
  const push = async (i: number, action: string) => {
    const step: LoopStep = {
      iteration: { i, score: +cur.score.total.toFixed(3), ssim: +cur.score.ssim.toFixed(3), palette: +cur.score.paletteDE.toFixed(2), layout: +cur.score.layout.toFixed(3), action, boxes: scene.boxes.length },
      scene: { ...scene, boxes: scene.boxes.map((b) => ({ ...b })) },
      render: cur.render,
      score: cur.score,
    };
    steps.push(step);
    await opts.onStep?.(step);
    await new Promise((r) => setTimeout(r, 0));
  };
  await push(0, "initial compile from genome");
  const visited = new Set<number>();
  let recoloured = false;

  // Greedy repair: propose candidates for the weakest metric, keep one only if the score rises.
  for (let i = 1; i <= opts.budget && cur.score.total < opts.threshold; i++) {
    const candidates: { scene: Scene; action: string }[] = [];
    if (!recoloured) { candidates.push({ scene: recolour(scene, srcMid), action: "recolour boxes from measured colour" }); recoloured = true; }
    for (let k = 0; k < 3; k++) {
      const r = refineWorst(scene, src, cur.score, visited);
      if (r) candidates.push({ scene: r.scene, action: `refine region ${r.tile}: ${r.note}` });
    }
    let best: { scene: Scene; action: string; ev: ReturnType<typeof evaluate> } | null = null;
    const rejected: string[] = [];
    for (const c of candidates) {
      const ev = evaluate(c.scene);
      if (ev.score.total > cur.score.total + 0.0005 && (!best || ev.score.total > best.ev.score.total)) best = { ...c, ev };
      else rejected.push(c.action.split(":")[0]);
    }
    if (!best) {
      await push(i, `no improving repair (${rejected.length} tried, rejected)`);
      if (visited.size >= 16) break;
      continue;
    }
    scene = best.scene;
    cur = best.ev;
    await push(i, best.action + (rejected.length ? ` · rejected ${rejected.length}` : ""));
  }
  return steps;
}

function recolour(s: Scene, src: Raster): Scene {
  const boxes = s.boxes.map((b) => {
    if (b.kind === "text") return b;
    const [r, g, bl] = meanColor(src, b.x * src.w, b.y * src.h, (b.x + b.w) * src.w, (b.y + b.h) * src.h);
    return { ...b, fill: rgbToHex([r, g, bl]) };
  });
  // background from border
  const bw = Math.max(1, Math.round(src.w * 0.02));
  const [r, g, b] = meanColor(src, 0, 0, src.w, bw);
  return { ...s, bg: s.gradient ? s.bg : rgbToHex([r, g, b]), boxes };
}

function refineWorst(s: Scene, src: Raster, score: Score, visited: Set<number>): { scene: Scene; tile: string; note: string } | null {
  // Aggregate tile error into a 4×4 region grid and take the worst unvisited region.
  const R = 4;
  const agg = new Float32Array(R * R);
  for (let ty = 0; ty < score.th; ty++)
    for (let tx = 0; tx < score.tw; tx++)
      agg[Math.min(R - 1, Math.floor((ty / score.th) * R)) * R + Math.min(R - 1, Math.floor((tx / score.tw) * R))] += score.tiles[ty * score.tw + tx];
  let worst = -1, wv = -1;
  for (let k = 0; k < agg.length; k++) if (!visited.has(k) && agg[k] > wv) { wv = agg[k]; worst = k; }
  if (worst < 0) return null;
  visited.add(worst);
  const rx = worst % R, ry = Math.floor(worst / R);
  const nx0 = rx / R, ny0 = ry / R, nx1 = (rx + 1) / R, ny1 = (ry + 1) / R;
  const x0 = Math.floor(nx0 * src.w), y0 = Math.floor(ny0 * src.h), x1 = Math.floor(nx1 * src.w), y1 = Math.floor(ny1 * src.h);
  const crop = downscale(cropRaster(src, x0, y0, x1, y1), 240);
  const local = structurePass(crop).layout;
  const map = (b: Box): Box => ({ ...b, x: nx0 + b.x * (nx1 - nx0), y: ny0 + b.y * (ny1 - ny0), w: b.w * (nx1 - nx0), h: b.h * (ny1 - ny0), radius: b.radius * (nx1 - nx0) });
  let boxes = local.map(map).flatMap((b) => (b.kind === "media" ? split(b, src) : [b]));
  let note = `re-measured ${boxes.length} boxes`;
  if (!boxes.length) {
    boxes = split({ x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0, fill: "#000000", kind: "media", radius: 0 }, src);
    note = "colour-field patch";
  }
  // Boxes that intersect the region are clipped out; the re-measured ones replace them.
  const kept: Box[] = [];
  for (const b of s.boxes) {
    const inside = b.x >= nx0 - 0.002 && b.y >= ny0 - 0.002 && b.x + b.w <= nx1 + 0.002 && b.y + b.h <= ny1 + 0.002;
    if (!inside) kept.push(b);
  }
  return { scene: { ...s, boxes: [...kept, ...boxes] }, tile: `r${ry + 1}c${rx + 1}`, note };
}

function split(b: Box, src: Raster): Box[] {
  const out: Box[] = [];
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 2; i++) {
      const x = b.x + (b.w * i) / 2, y = b.y + (b.h * j) / 2, w = b.w / 2, h = b.h / 2;
      out.push({ ...b, x, y, w, h, radius: 0, fill: rgbToHex(meanColor(src, x * src.w, y * src.h, (x + w) * src.w, (y + h) * src.h)) });
    }
  return out;
}

export function cropRaster(r: Raster, x0: number, y0: number, x1: number, y1: number): Raster {
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) data.set(r.data.subarray(((y0 + y) * r.w + x0) * 4, ((y0 + y) * r.w + x0 + w) * 4), y * w * 4);
  return { w, h, data };
}
