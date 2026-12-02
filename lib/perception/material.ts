import { deltaE, hexToLab, rgbToOklab } from "../color";
import type { Box, DomFacts, MaterialPass } from "../types";
import { luma, meanColor, sobel, type Raster } from "./raster";

/**
 * Measurable surface effects:
 * - grain: high-frequency noise in otherwise flat regions (mean |Laplacian| where gradient is low)
 * - glow: soft radial fields that are bright and chromatic relative to their surroundings
 * - glass: smooth translucent panels with a light rim over a busier backdrop
 * - shadow: soft dark falloff under blocks; hardShadow: offset solid copies (neo-brutalist)
 * - outline: share of blocks drawn with a visible border
 * Annotates `boxes` in place with `shadow` when a hard offset shadow is found (the renderer uses it).
 */
export function materialPass(r: Raster, boxes: Box[], bgHex: string, dom?: DomFacts): MaterialPass {
  const W = r.w, H = r.h;
  const L = luma(r);
  const edge = sobel(L, W, H);
  const bg = hexToLab(bgHex);

  let lapSum = 0, lapN = 0, flat = 0;
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const lap = Math.abs(4 * L[i] - L[i - 1] - L[i + 1] - L[i - W] - L[i + W]);
      if (edge[i] < 0.05) { lapSum += lap; lapN++; }
      if (lap < 0.002) flat++;
    }
  const grain = clamp(((lapN ? lapSum / lapN : 0) - 0.006) * 55);
  const flatness = flat / (W * H);

  // Glow: radial media boxes whose centre is lighter and more chromatic than the backdrop.
  let glow = 0;
  for (const b of boxes) {
    if (!b.radial) continue;
    const c = hexToLab(b.radial[0]);
    const lift = c[0] - bg[0], chroma = Math.hypot(c[1], c[2]);
    if (lift > 0.08 && chroma > 0.06) glow = Math.max(glow, clamp(0.35 + lift * 1.2 + chroma * 2 + Math.min(0.2, b.w * b.h * 2)));
  }

  // Glass: low-detail interior that is not perfectly flat, a light top rim, busy surroundings.
  let glassHits = 0;
  for (const b of boxes.filter((b) => b.kind === "block" && b.w * b.h > 0.02)) {
    const x0 = Math.floor(b.x * W), y0 = Math.floor(b.y * H), x1 = Math.floor((b.x + b.w) * W), y1 = Math.floor((b.y + b.h) * H);
    let inner = 0, n = 0, mean = 0, vari = 0;
    for (let y = y0 + 3; y < y1 - 3; y += 2) for (let x = x0 + 3; x < x1 - 3; x += 2) { const i = y * W + x; inner += edge[i]; mean += L[i]; vari += L[i] * L[i]; n++; }
    if (!n) continue;
    inner /= n; mean /= n; vari = vari / n - mean * mean;
    let around = 0, an = 0;
    const pad = Math.round(W * 0.03);
    for (let y = Math.max(0, y0 - pad); y < Math.min(H, y1 + pad); y += 2)
      for (let x = Math.max(0, x0 - pad); x < Math.min(W, x1 + pad); x += 2) {
        if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
        around += edge[y * W + x]; an++;
      }
    around = an ? around / an : 0;
    let rim = 0;
    for (let x = x0 + 4; x < x1 - 4; x++) rim += L[Math.min(H - 1, y0 + 1) * W + x];
    rim /= Math.max(1, x1 - x0 - 8);
    if (inner < 0.04 && vari > 0.00004 && around > inner * 2.5 + 0.01 && rim > mean + 0.025) glassHits++;
  }
  let glass = clamp(glassHits * 0.3);

  // Soft shadow under blocks vs hard offset shadow; outline share.
  let softHits = 0, hardHits = 0, sb = 0, outlined = 0, blocks = 0;
  for (const b of boxes.filter((b) => b.kind === "block" || b.kind === "button")) {
    blocks++;
    if (b.border) outlined++;
    if (b.w < 0.06) continue;
    const x1 = Math.floor((b.x + b.w) * W), y1 = Math.floor((b.y + b.h) * H);
    const off = Math.max(2, Math.round(W * 0.004));
    if (y1 + off * 2 >= H || x1 + off * 2 >= W) continue;
    sb++;
    // probe just outside bottom-right corner region, inset from the corner
    const px = meanColor(r, Math.floor((b.x + b.w * 0.5) * W), y1 + 1, Math.floor((b.x + b.w * 0.6) * W), y1 + off);
    const far = meanColor(r, Math.floor((b.x + b.w * 0.5) * W), y1 + off * 3, Math.floor((b.x + b.w * 0.6) * W), y1 + off * 4);
    const near = rgbToOklab(...px), farL = rgbToOklab(...far);
    const drop = farL[0] - near[0];
    if (drop > 0.25 && deltaE(near, farL) > 0.2) {
      hardHits++;
      b.shadow = b.border ?? "#000000";
    } else if (drop > 0.02) softHits++;
  }
  let shadow = sb ? clamp((softHits / sb) * 1.2) : 0;
  const hardShadow = sb ? clamp((hardHits / sb) * 1.1) : 0;
  const outline = blocks ? outlined / blocks : 0;

  if (dom) {
    if (dom.backdropBlur > 0) glass = Math.max(glass, Math.min(0.95, 0.6 + dom.backdropBlur * 0.05));
    if (dom.shadows > 3) shadow = Math.max(shadow, Math.min(0.9, 0.4 + dom.shadows * 0.02));
  }

  const effects = [
    { name: "grain / noise", confidence: grain },
    { name: "glow", confidence: glow },
    { name: "glassmorphism", confidence: glass },
    { name: "soft shadow depth", confidence: shadow },
    { name: "hard offset shadow", confidence: hardShadow },
    { name: "outlined shapes", confidence: clamp(outline * 1.2) },
    { name: "flat colour", confidence: clamp(flatness * 1.05) },
  ].filter((e) => e.confidence > 0.25).map((e) => ({ ...e, confidence: +e.confidence.toFixed(2) }))
    .sort((a, b) => b.confidence - a.confidence);
  if (dom && dom.gradients > 2) effects.push({ name: "CSS gradients", confidence: 0.9 });

  return {
    effects,
    grain: +grain.toFixed(2), glow: +glow.toFixed(2), glass: +glass.toFixed(2), shadow: +shadow.toFixed(2),
    flatness: +flatness.toFixed(2), outline: +outline.toFixed(2), hardShadow: +hardShadow.toFixed(2),
  };
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
