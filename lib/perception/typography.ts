import { deltaE, hexToLab, rgbToOklab } from "../color";
import type { Box, DomFacts, TypePass } from "../types";
import type { Raster } from "./raster";

const RATIOS: [number, string][] = [
  [1.067, "minor second"], [1.125, "major second"], [1.2, "minor third"], [1.25, "major third"],
  [1.333, "perfect fourth"], [1.414, "augmented fourth"], [1.5, "perfect fifth"], [1.618, "golden ratio"],
];

// Shipped glyph-class index: closest free (Google Fonts, open licence) and paid families per class.
export const FONT_INDEX: Record<TypePass["classification"]["value"], { free: string[]; paid: string[] }> = {
  "geometric grotesk": { free: ["Inter Tight", "Manrope", "Plus Jakarta Sans", "Outfit", "Space Grotesk"], paid: ["Circular", "Gilroy", "Futura PT"] },
  "neo-grotesk": { free: ["Inter", "Geist", "Roboto Flex", "Public Sans", "IBM Plex Sans"], paid: ["Helvetica Now", "SF Pro", "Neue Haas Grotesk"] },
  humanist: { free: ["Source Sans 3", "Open Sans", "Nunito Sans", "Lato", "Fira Sans"], paid: ["Frutiger", "Myriad", "Gill Sans Nova"] },
  serif: { free: ["Newsreader", "Source Serif 4", "Lora", "Literata", "Crimson Pro"], paid: ["Tiempos Text", "Lyon Text", "GT Super"] },
  "display serif": { free: ["Instrument Serif", "Playfair Display", "Fraunces", "DM Serif Display", "Cormorant"], paid: ["Canela", "Ogg", "Editorial New"] },
  mono: { free: ["JetBrains Mono", "IBM Plex Mono", "Geist Mono", "Space Mono", "Fira Code"], paid: ["Berkeley Mono", "SF Mono", "Söhne Mono"] },
};

interface Line { h: number; stroke: number; contrast: number; periodicity: number; x0: number; x1: number; y: number }

/** Analyse text boxes at high resolution: line heights, stroke widths, stroke contrast, rhythm. */
function measureLines(r: Raster, boxes: Box[], bgHex: string): Line[] {
  const bg = hexToLab(bgHex);
  const lines: Line[] = [];
  for (const b of boxes.filter((b) => b.kind === "text" || b.kind === "button").slice(0, 60)) {
    const x0 = Math.floor(b.x * r.w), x1 = Math.ceil((b.x + b.w) * r.w);
    const y0 = Math.floor(b.y * r.h), y1 = Math.ceil((b.y + b.h) * r.h);
    if (x1 - x0 < 6 || y1 - y0 < 4) continue;
    const ink = (x: number, y: number) => {
      const p = (y * r.w + x) * 4;
      return deltaE(rgbToOklab(r.data[p], r.data[p + 1], r.data[p + 2]), bg) > 0.18;
    };
    // row projection -> text lines
    const rows: number[] = [];
    for (let y = y0; y < y1; y++) { let n = 0; for (let x = x0; x < x1; x++) if (ink(x, y)) n++; rows.push(n); }
    let s = -1;
    for (let i = 0; i <= rows.length; i++) {
      const on = i < rows.length && rows[i] > 0;
      if (on && s < 0) s = i;
      if (!on && s >= 0) {
        const ly0 = y0 + s, ly1 = y0 + i;
        if (ly1 - ly0 >= 3) {
          // horizontal ink runs ≈ vertical stem widths; vertical runs ≈ horizontal stroke thickness
          const hr: number[] = [], vr: number[] = [];
          const col: number[] = [];
          for (let y = ly0; y < ly1; y++) {
            let run = 0;
            for (let x = x0; x <= x1; x++) { if (x < x1 && ink(x, y)) run++; else if (run) { hr.push(run); run = 0; } }
          }
          for (let x = x0; x < x1; x++) {
            let run = 0, cn = 0;
            for (let y = ly0; y <= ly1; y++) { if (y < ly1 && ink(x, y)) { run++; cn++; } else if (run) { vr.push(run); run = 0; } }
            col.push(cn > 0 ? 1 : 0);
          }
          const med = (a: number[]) => (a.length ? [...a].sort((p, q) => p - q)[a.length >> 1] : 1);
          lines.push({ h: ly1 - ly0, stroke: med(hr), contrast: med(hr) / Math.max(1, med(vr)), periodicity: rhythm(col), x0, x1, y: ly0 });
        }
        s = -1;
      }
    }
  }
  return lines;
}

/** Autocorrelation peak of the column ink signal — monospace text is strongly periodic. */
function rhythm(col: number[]) {
  if (col.length < 24) return 0;
  const mean = col.reduce((s, v) => s + v, 0) / col.length;
  const c = col.map((v) => v - mean);
  const e = c.reduce((s, v) => s + v * v, 0) || 1;
  let best = 0;
  for (let lag = 3; lag < Math.min(40, col.length / 3); lag++) {
    let s = 0;
    for (let i = lag; i < c.length; i++) s += c[i] * c[i - lag];
    best = Math.max(best, s / e);
  }
  return best;
}

export function typePass(r: Raster, boxes: Box[], bgHex: string, dom?: DomFacts): TypePass {
  const lines = measureLines(r, boxes, bgHex);
  const toPx = (h: number) => Math.round(((h / r.w) * 1440) / 0.72); // cap-to-em ≈ 0.72
  let sizes = [...new Set(lines.map((l) => toPx(l.h)))].sort((a, b) => a - b);
  // Cluster sizes within 8%.
  sizes = sizes.filter((v, i) => i === 0 || v / sizes[i - 1] > 1.08);

  let ratio = 1.25, ratioConf = 0.3;
  if (sizes.length >= 2) {
    const rs: number[] = [];
    for (let i = 1; i < sizes.length; i++) rs.push(sizes[i] / sizes[i - 1]);
    const g = Math.exp(rs.reduce((s, v) => s + Math.log(v), 0) / rs.length);
    const snapped = RATIOS.reduce((b, c) => (Math.abs(c[0] - g) < Math.abs(b[0] - g) ? c : b));
    ratio = snapped[0];
    ratioConf = Math.max(0.3, Math.min(0.85, 0.85 - Math.abs(snapped[0] - g) * 3 - (sizes.length < 3 ? 0.2 : 0)));
  }

  const med = (a: number[]) => (a.length ? [...a].sort((p, q) => p - q)[a.length >> 1] : 0);
  const strokeRatio = med(lines.map((l) => l.stroke / l.h));
  const contrast = med(lines.map((l) => l.contrast));
  const period = med(lines.map((l) => l.periodicity));
  const biggest = [...lines].sort((a, b) => b.h - a.h)[0];

  let cls: TypePass["classification"]["value"] = "neo-grotesk";
  let conf = 0.38;
  if (period > 0.72) { cls = "mono"; conf = 0.5 + Math.min(0.3, period - 0.72); }
  else if (contrast > 1.9) { cls = biggest && toPx(biggest.h) > 40 ? "display serif" : "serif"; conf = 0.42; }
  else if (strokeRatio > 0 && strokeRatio < 0.085) { cls = "geometric grotesk"; conf = 0.36; }
  else if (contrast < 1.15 && strokeRatio > 0.11) { cls = "humanist"; conf = 0.32; }
  const weight = strokeRatio > 0.16 ? "700-800 (bold)" : strokeRatio > 0.12 ? "500-600 (medium)" : strokeRatio > 0 ? "300-400 (regular)" : "unknown";

  const matches = FONT_INDEX[cls];
  const pass: TypePass = {
    classification: { value: cls, confidence: +conf.toFixed(2), source: "measured" },
    display: { value: matches.free[0], confidence: +(conf * 0.7).toFixed(2), source: "heuristic" },
    body: { value: cls === "display serif" ? FONT_INDEX["neo-grotesk"].free[0] : matches.free[0], confidence: +(conf * 0.6).toFixed(2), source: "heuristic" },
    matches,
    scaleRatio: { value: ratio, confidence: +ratioConf.toFixed(2), source: "measured" },
    sizes: sizes.length ? sizes.slice(0, 8) : [14, 16, 20, 25, 31, 39],
    weights: { value: weight, confidence: lines.length > 3 ? 0.55 : 0.3, source: "measured" },
    tracking: { value: biggest && toPx(biggest.h) > 48 ? "tight (-0.02em) on display" : "normal", confidence: 0.3, source: "heuristic" },
  };

  // Live DOM beats pixels: real font-family names and sizes.
  if (dom && dom.fonts.length) {
    const fams = dom.fonts.map((f) => f.family);
    pass.display = { value: fams[0], confidence: 0.92, source: "dom" };
    pass.body = { value: fams[1] ?? fams[0], confidence: 0.88, source: "dom" };
    const lc = fams.join(" ").toLowerCase();
    if (/mono|code|courier/.test(lc)) pass.classification = { value: "mono", confidence: 0.85, source: "dom" };
    else if (/serif|garamond|playfair|tiempos|georgia|times|fraunces|canela/.test(lc) && !/sans/.test(lc)) pass.classification = { value: "serif", confidence: 0.8, source: "dom" };
    else if (/inter|helvetica|geist|sf pro|roboto|arial|system-ui/.test(lc)) pass.classification = { value: "neo-grotesk", confidence: 0.85, source: "dom" };
    else if (/circular|futura|manrope|jakarta|outfit|poppins|montserrat|gilroy|space grotesk/.test(lc)) pass.classification = { value: "geometric grotesk", confidence: 0.85, source: "dom" };
    pass.matches = FONT_INDEX[pass.classification.value];
  }
  if (dom && dom.fontSizes.length >= 3) {
    const s = [...new Set(dom.fontSizes.filter((v) => v >= 10 && v <= 160))].sort((a, b) => a - b);
    pass.sizes = s.slice(0, 10);
    const rs = s.slice(1).map((v, i) => v / s[i]).filter((v) => v > 1.04);
    if (rs.length) {
      const g = Math.exp(rs.reduce((a, v) => a + Math.log(v), 0) / rs.length);
      const snapped = RATIOS.reduce((b, c) => (Math.abs(c[0] - g) < Math.abs(b[0] - g) ? c : b));
      pass.scaleRatio = { value: snapped[0], confidence: 0.75, source: "dom" };
    }
  }
  return pass;
}

export const ratioName = (r: number) => RATIOS.find(([v]) => Math.abs(v - r) < 0.01)?.[1] ?? "custom";
