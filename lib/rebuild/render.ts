import { hexToRgb } from "../color";
import type { Box } from "../types";
import type { Raster } from "../perception/raster";

export interface Scene {
  bg: string;
  gradient?: { from: string; to: string; angle: number } | null;
  boxes: Box[];
  aspect: number; // w/h
}

/**
 * Deterministic software renderer for a rebuild scene. It draws exactly the primitives the
 * generated HTML/React uses (rounded rects, text as line blocks, gradients), so the score the
 * verify loop reports is the score of what ships. Runs in browser and Node (MCP, tests).
 */
export function renderScene(s: Scene, w: number): Raster {
  const h = Math.max(1, Math.round(w / s.aspect));
  const data = new Uint8ClampedArray(w * h * 4);
  const bg = hexToRgb(s.bg);
  if (s.gradient) {
    const a = hexToRgb(s.gradient.from), b = hexToRgb(s.gradient.to);
    const ang = (s.gradient.angle * Math.PI) / 180;
    const dx = Math.sin(ang), dy = -Math.cos(ang);
    const len = Math.abs(w * dx) + Math.abs(h * dy);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const t = Math.max(0, Math.min(1, ((x - w / 2) * dx + (y - h / 2) * dy) / len + 0.5));
        const p = (y * w + x) * 4;
        data[p] = a[0] + (b[0] - a[0]) * t; data[p + 1] = a[1] + (b[1] - a[1]) * t; data[p + 2] = a[2] + (b[2] - a[2]) * t; data[p + 3] = 255;
      }
  } else {
    for (let p = 0; p < data.length; p += 4) { data[p] = bg[0]; data[p + 1] = bg[1]; data[p + 2] = bg[2]; data[p + 3] = 255; }
  }
  for (const b of s.boxes) drawBox(data, w, h, b, s.bg);
  return { w, h, data };
}

function fillRect(data: Uint8ClampedArray, w: number, h: number, x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number], r = 0) {
  const xa = Math.max(0, Math.round(x0)), xb = Math.min(w, Math.round(x1));
  const ya = Math.max(0, Math.round(y0)), yb = Math.min(h, Math.round(y1));
  r = Math.min(r, (xb - xa) / 2, (yb - ya) / 2);
  for (let y = ya; y < yb; y++)
    for (let x = xa; x < xb; x++) {
      if (r > 0.5) {
        const cx = x < xa + r ? xa + r : x > xb - r - 1 ? xb - r - 1 : x;
        const cy = y < ya + r ? ya + r : y > yb - r - 1 ? yb - r - 1 : y;
        if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      }
      const p = (y * w + x) * 4;
      data[p] = rgb[0]; data[p + 1] = rgb[1]; data[p + 2] = rgb[2]; data[p + 3] = 255;
    }
}

/** Deterministic pseudo line lengths so text blocks look like ragged paragraphs. */
export const lineWidth = (i: number, n: number) => (n === 1 ? 1 : i === n - 1 ? 0.55 + ((i * 37) % 30) / 100 : 0.86 + ((i * 53) % 14) / 100);

/** Text is drawn as an x-height band per line, tinted by measured ink coverage, so a skeleton
 *  line carries the same average colour as the real glyphs it stands in for. */
export const TEXT_BAND = [0.3, 0.8] as const;
function drawBox(data: Uint8ClampedArray, w: number, h: number, b: Box, bgHex: string) {
  const x0 = b.x * w, y0 = b.y * h, x1 = (b.x + b.w) * w, y1 = (b.y + b.h) * h;
  const rgb = hexToRgb(b.fill);
  if (b.kind === "text") {
    const n = b.lines ?? 1;
    const pitch = (y1 - y0) / n;
    const bandFrac = TEXT_BAND[1] - TEXT_BAND[0];
    const t = Math.min(1, (b.ink ?? 0.45) / bandFrac);
    const bg = hexToRgb(bgHex);
    const tint: [number, number, number] = [0, 1, 2].map((k) => Math.round(bg[k] + (rgb[k] - bg[k]) * t)) as [number, number, number];
    for (let i = 0; i < n; i++) {
      const ly0 = y0 + i * pitch + pitch * TEXT_BAND[0], ly1 = y0 + i * pitch + pitch * TEXT_BAND[1];
      fillRect(data, w, h, x0, ly0, x0 + (x1 - x0) * lineWidth(i, n), ly1, tint, 0);
    }
    return;
  }
  if (b.radial) {
    // elliptical radial gradient, transparent-to-edge colour blend like CSS radial-gradient(closest-side)
    const c0 = hexToRgb(b.radial[0]), c1 = hexToRgb(b.radial[1]);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++)
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, Math.ceil(x1)); x++) {
        const d = Math.min(1, Math.hypot((x - cx) / rx, (y - cy) / ry));
        const p = (y * w + x) * 4;
        for (let k = 0; k < 3; k++) data[p + k] = c0[k] + (c1[k] - c0[k]) * d;
      }
    return;
  }
  if (b.shadow) {
    const o = w * 0.0055;
    fillRect(data, w, h, x0 + o, y0 + o, x1 + o, y1 + o, hexToRgb(b.shadow), b.radius * w);
  }
  if (b.border) {
    const bw = Math.max(1, w * 0.003);
    fillRect(data, w, h, x0, y0, x1, y1, hexToRgb(b.border), b.radius * w);
    fillRect(data, w, h, x0 + bw, y0 + bw, x1 - bw, y1 - bw, rgb, Math.max(0, b.radius * w - bw));
    return;
  }
  fillRect(data, w, h, x0, y0, x1, y1, rgb, b.radius * w);
}
