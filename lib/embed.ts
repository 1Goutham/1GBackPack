import { hexToLab } from "./color";
import type { EmbeddingSpace, Genome, Reference } from "./types";

// Per-dimension embeddings so search can move along one axis: "same motion, different palette".
const FAMILY_VOCAB = ["Apple-glass", "Swiss / International", "Neo-brutalist", "Y2K / chrome", "Bento grid", "Dark SaaS glow", "Editorial", "Minimal mono", "Terminal / hacker", "Grainy gradient"];
const TECH_VOCAB = ["glassmorphism", "grain overlay", "glow", "soft shadows", "gradient background", "dark mode", "bento grid", "card grid", "big type hero", "large radius", "generous whitespace", "spring motion", "expo ease-out", "staggered reveal", "fade", "slide up", "hard cuts"];

export function embed(g: Genome, layoutThumb?: number[]): Record<EmbeddingSpace, number[]> {
  // colour: weighted OKLab moments + 12-bin hue histogram + role colours
  const hue = new Array(12).fill(0);
  let L = 0, A = 0, B = 0;
  for (const s of g.colour.palette) {
    const [l, a, b] = hexToLab(s.hex);
    L += l * s.weight; A += a * s.weight; B += b * s.weight;
    if (s.oklch[1] > 0.03) hue[Math.floor(s.oklch[2] / 30) % 12] += s.weight * s.oklch[1] * 6;
  }
  const roles = [g.colour.roles.bg, g.colour.roles.text, g.colour.roles.accent].flatMap((h) => { const [l, a, b] = hexToLab(h); return [l, a * 3, b * 3]; });
  const colour = [L, A * 3, B * 3, ...hue, ...roles];

  // layout: coarse occupancy grid of boxes (8×8) + structure stats
  const grid = layoutThumb ?? occupancy(g);
  const s = g.structure;
  const layout = [...grid, s.columns.value / 6, s.whitespace, s.symmetry, s.density, Math.min(1, s.radius.value / 32)];

  // motion: mean bezier + durations + counts
  const curves = (g.motion?.curves ?? []).filter((c) => c.property !== "cut");
  const mean = [0, 1, 2, 3].map((k) => (curves.length ? curves.reduce((a, c) => a + c.bezier[k], 0) / curves.length : [0.25, 0.1, 0.25, 1][k]));
  const motion = [...mean, Math.min(1, (curves[0]?.duration_ms ?? 0) / 1200), Math.min(1, curves.length / 10), curves.some((c) => c.stagger_ms) ? 1 : 0, g.motion ? 1 : 0];

  // semantic: lineage + techniques + mood one-hots
  const semantic = [
    ...FAMILY_VOCAB.map((f) => (g.lineage.family.value === f ? g.lineage.family.confidence : g.lineage.alternatives.find((a) => a.name === f)?.confidence ?? 0)),
    ...TECH_VOCAB.map((t) => (g.techniques.includes(t) ? 1 : 0)),
    g.colour.mood.dark ? 1 : 0, g.colour.mood.saturation === "vivid" ? 1 : 0, g.colour.mood.temperature === "warm" ? 1 : 0,
  ];
  return { colour, layout, motion, semantic };
}

function occupancy(g: Genome) {
  const cells = new Array(64).fill(0);
  for (const b of g.structure.layout) {
    for (let gy = 0; gy < 8; gy++)
      for (let gx = 0; gx < 8; gx++) {
        const cx0 = gx / 8, cy0 = gy / 8;
        const ix = Math.max(0, Math.min(b.x + b.w, cx0 + 0.125) - Math.max(b.x, cx0));
        const iy = Math.max(0, Math.min(b.y + b.h, cy0 + 0.125) - Math.max(b.y, cy0));
        cells[gy * 8 + gx] += (ix * iy) / (0.125 * 0.125) * (b.kind === "text" ? 0.6 : 1);
      }
  }
  return cells.map((v) => Math.min(1, v));
}

export function cosine(a: number[], b: number[]) {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}

export function similar(ref: Reference, all: Reference[], space: EmbeddingSpace, k = 6) {
  if (!ref.embeddings) return [];
  return all
    .filter((r) => r.id !== ref.id && r.embeddings)
    .map((r) => ({ ref: r, score: cosine(ref.embeddings![space], r.embeddings![space]) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

/** 2D projection for the Taste Map: PCA by power iteration (no deps). */
export function project2d(vectors: number[][]): [number, number][] {
  const n = vectors.length;
  if (!n) return [];
  if (n === 1) return [[0, 0]];
  const d = vectors[0].length;
  const mean = new Array(d).fill(0);
  for (const v of vectors) for (let i = 0; i < d; i++) mean[i] += v[i] / n;
  const X = vectors.map((v) => v.map((x, i) => x - mean[i]));
  const comps: number[][] = [];
  for (let c = 0; c < 2; c++) {
    let w = Array.from({ length: d }, (_, i) => Math.sin(i * 12.9898 + c * 78.233));
    for (let it = 0; it < 60; it++) {
      const next = new Array(d).fill(0);
      for (const x of X) {
        const s = x.reduce((a, xi, i) => a + xi * w[i], 0);
        for (let i = 0; i < d; i++) next[i] += s * x[i];
      }
      for (const p of comps) { const dot = next.reduce((a, v, i) => a + v * p[i], 0); for (let i = 0; i < d; i++) next[i] -= dot * p[i]; }
      const norm = Math.hypot(...next) || 1;
      w = next.map((v) => v / norm);
    }
    comps.push(w);
  }
  return X.map((x) => [x.reduce((a, xi, i) => a + xi * comps[0][i], 0), x.reduce((a, xi, i) => a + xi * comps[1][i], 0)]);
}

export const fullVector = (r: Reference) =>
  r.embeddings ? [...r.embeddings.semantic.map((v) => v * 1.4), ...r.embeddings.colour, ...r.embeddings.layout.map((v) => v * 0.5), ...r.embeddings.motion] : [];
