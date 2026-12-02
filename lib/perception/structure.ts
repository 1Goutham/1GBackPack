import { deltaE, rgbToHex, rgbToOklab, type Lab } from "../color";
import type { Box, BoxKind, ComponentGuess, StructurePass } from "../types";
import { luma, meanColor, sobel, type Raster } from "./raster";

const NOMINAL = 1440; // spacing values are reported at a 1440px-wide canvas

interface Region { x0: number; y0: number; x1: number; y1: number; bg: Lab; depth: number }
interface Ctx { r: Raster; lab: Float32Array; edge: Float32Array; boxes: Box[]; gapsH: number[]; gapsV: number[]; rows: { y: number; xs: [number, number][] }[] }

function labAt(c: Ctx, x: number, y: number): Lab {
  const i = (y * c.r.w + x) * 3;
  return [c.lab[i], c.lab[i + 1], c.lab[i + 2]];
}

/** A pixel is "ink" if it differs from the region background or sits on an edge.
 *  ΔE_ok 0.028 is roughly one just-noticeable step, low enough for dark UIs' subtle surfaces. */
const FG_DE = 0.028;
function isFg(c: Ctx, x: number, y: number, bg: Lab) {
  return deltaE(labAt(c, x, y), bg) > FG_DE || c.edge[y * c.r.w + x] > 0.12;
}

function regionBg(c: Ctx, g: Region): Lab {
  // Mode-ish: average of the region's 1px border, robust enough for UI screenshots.
  const pts: Lab[] = [];
  const stepX = Math.max(1, Math.floor((g.x1 - g.x0) / 24)), stepY = Math.max(1, Math.floor((g.y1 - g.y0) / 24));
  for (let x = g.x0; x < g.x1; x += stepX) { pts.push(labAt(c, x, g.y0)); pts.push(labAt(c, x, g.y1 - 1)); }
  for (let y = g.y0; y < g.y1; y += stepY) { pts.push(labAt(c, g.x0, y)); pts.push(labAt(c, g.x1 - 1, y)); }
  // Pick the point with most neighbours within ΔE 0.05 (a cheap mode).
  let best = pts[0], bn = -1;
  for (const p of pts) {
    let n = 0;
    for (const q of pts) if (deltaE(p, q) < 0.05) n++;
    if (n > bn) { bn = n; best = p; }
  }
  return best;
}

function profile(c: Ctx, g: Region, axis: "row" | "col") {
  const len = axis === "row" ? g.y1 - g.y0 : g.x1 - g.x0;
  const span = axis === "row" ? g.x1 - g.x0 : g.y1 - g.y0;
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let n = 0;
    for (let j = 0; j < span; j++) {
      const x = axis === "row" ? g.x0 + j : g.x0 + i;
      const y = axis === "row" ? g.y0 + i : g.y0 + j;
      if (isFg(c, x, y, g.bg)) n++;
    }
    out[i] = n / span;
  }
  return out;
}

/** Runs of "content" separated by gaps of at least minGap empty lines. */
function segments(p: Float32Array, minGap: number) {
  const segs: [number, number][] = [];
  let start = -1, gap = 0;
  for (let i = 0; i < p.length; i++) {
    const on = p[i] > 0.015;
    if (on) {
      if (start < 0) start = i;
      gap = 0;
    } else if (start >= 0) {
      gap++;
      if (gap >= minGap) { segs.push([start, i - gap + 1]); start = -1; gap = 0; }
    }
  }
  if (start >= 0) segs.push([start, p.length - gap]);
  return segs;
}

function stats(c: Ctx, x0: number, y0: number, x1: number, y1: number) {
  const W = c.r.w;
  let edgeSum = 0, n = 0, varL = 0, meanL = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) { edgeSum += c.edge[y * W + x]; const L = labAt(c, x, y)[0]; meanL += L; varL += L * L; n++; }
  if (!n) return { density: 0, varL: 0 };
  meanL /= n;
  return { density: edgeSum / n, varL: Math.max(0, varL / n - meanL * meanL) };
}

/** Count text lines as peaks in the row-ink profile separated by clear valleys. */
function countLines(p: Float32Array) {
  const max = Math.max(...p);
  if (max <= 0) return 1;
  let lines = 0, inPeak = false;
  for (const v of p) {
    if (!inPeak && v > max * 0.45) { inPeak = true; lines++; }
    else if (inPeak && v < max * 0.12) inPeak = false;
  }
  return Math.max(1, lines);
}

function classify(c: Ctx, _g: Region, x0: number, y0: number, x1: number, y1: number, parentBg: Lab): Box {
  const W = c.r.w, H = c.r.h;
  const bw = (x1 - x0) / W, bh = (y1 - y0) / H;
  const all = stats(c, x0, y0, x1, y1);
  // Interior (inset 18%) tells a bordered/shadowed panel apart from text or a photo.
  const ix = Math.round((x1 - x0) * 0.18), iy = Math.round((y1 - y0) * 0.18);
  const inner = stats(c, x0 + ix, y0 + iy, x1 - ix, y1 - iy);
  const ownBg = regionBg(c, { x0, y0, x1, y1, bg: parentBg, depth: 0 });
  const innerCol = rgbToOklab(...meanColor(c.r, x0 + ix, y0 + iy, x1 - ix, y1 - iy));
  const fillDiff = deltaE(innerCol, parentBg);
  const rowP = profile(c, { x0, y0, x1, y1, bg: parentBg, depth: 0 }, "row");
  let ink = 0;
  for (const v of rowP) ink += v;
  ink /= rowP.length || 1;

  let kind: BoxKind;
  const big = bw * bh > 0.004 && (x1 - x0) > 10 && (y1 - y0) > 10;
  const ringDiff = deltaE(ownBg, parentBg);
  const ringC = Math.hypot(ownBg[1], ownBg[2]);
  if (big && inner.varL < 0.0025 && inner.density < 0.03 && fillDiff > FG_DE) kind = "block";
  else if (ringDiff > 0.05 && bh < 0.12 && bw < 0.35 && (x1 - x0) > 8 && ringC + ringDiff > 0.12 && inner.varL < 0.03) kind = "button";
  else if (!big && all.varL > 0.0015) kind = "text";
  else if (all.density > 0.03 && all.varL > 0.004 && ink < 0.75 && (bh < 0.35 || bw / bh > 1.6)) kind = "text";
  else if (all.varL > 0.004 && bw * bh > 0.006) kind = "media";
  else kind = "block";

  const box: Box = { x: x0 / W, y: y0 / H, w: bw, h: bh, fill: "#000000", kind, radius: 0 };
  if (kind === "text") {
    box.fill = rgbToHex(darkestOrLightest(c, x0, y0, x1, y1, parentBg));
    box.lines = countLines(rowP);
    box.ink = +Math.min(1, ink * 1.6).toFixed(2);
  } else if (kind === "media") {
    box.fill = rgbToHex(meanColor(c.r, x0, y0, x1, y1));
    // Soft radial field (glow / orb): smooth inside, centre differs from the edge ring.
    const cw = (x1 - x0) * 0.15, ch = (y1 - y0) * 0.15, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const centre = meanColor(c.r, cx - cw, cy - ch, cx + cw, cy + ch);
    if (all.density < 0.05 && deltaE(rgbToOklab(...centre), ownBg) > 0.06) box.radial = [rgbToHex(centre), rgbToHex(meanLabToRgb(ownBg))];
  } else if (kind === "button") {
    box.fill = rgbToHex(meanLabToRgb(ownBg));
    box.radius = cornerRadius(c, x0, y0, x1, y1, ownBg, parentBg) / W;
  } else {
    box.fill = rgbToHex(meanLabToRgb(innerCol));
    box.radius = cornerRadius(c, x0, y0, x1, y1, innerCol, parentBg) / W;
    // A ring that differs from both the fill and the parent is a border.
    if (deltaE(ownBg, innerCol) > 0.08 && ringDiff > 0.08) box.border = rgbToHex(meanLabToRgb(ownBg));
  }
  return box;
}

const meanLabToRgb = (l: Lab) => {
  // tiny local inverse to avoid an import cycle in hot path
  const lp = Math.pow(l[0] + 0.3963377774 * l[1] + 0.2158037573 * l[2], 3);
  const mp = Math.pow(l[0] - 0.1055613458 * l[1] - 0.0638541728 * l[2], 3);
  const sp = Math.pow(l[0] - 0.0894841775 * l[1] - 1.291485548 * l[2], 3);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055))));
  return [
    f(4.0767416621 * lp - 3.3077115913 * mp + 0.2309699292 * sp),
    f(-1.2684380046 * lp + 2.6097574011 * mp - 0.3413193965 * sp),
    f(-0.0041960863 * lp - 0.7034186147 * mp + 1.707614701 * sp),
  ] as [number, number, number];
};

/** For text, the ink colour is the pixel cluster furthest from the background. */
function darkestOrLightest(c: Ctx, x0: number, y0: number, x1: number, y1: number, bg: Lab): [number, number, number] {
  let best: Lab = bg, bd = 0;
  const acc = [0, 0, 0]; let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const p = labAt(c, x, y), d = deltaE(p, bg);
      if (d > bd) { bd = d; best = p; }
    }
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const p = labAt(c, x, y);
      if (deltaE(p, best) < bd * 0.35) { acc[0] += p[0]; acc[1] += p[1]; acc[2] += p[2]; n++; }
    }
  return meanLabToRgb(n ? [acc[0] / n, acc[1] / n, acc[2] / n] : best);
}

function cornerRadius(c: Ctx, x0: number, y0: number, x1: number, y1: number, fill: Lab, parentBg: Lab) {
  // Walk the diagonal in from each corner while pixels still look like the parent background.
  // The arc sits r(1 − 1/√2) in from the corner on each axis. Median of 4 corners, sub-pixel by
  // interpolating the colour transition.
  const max = Math.min(x1 - x0, y1 - y0) / 2;
  const span = deltaE(fill, parentBg) || 1;
  const walk = (sx: number, sy: number, dx: number, dy: number) => {
    let d = 0;
    while (d < max) {
      const t = deltaE(labAt(c, sx + dx * d, sy + dy * d), parentBg) / span;
      if (t > 0.5) return d - 0.5 + (1 - t);
      d++;
    }
    return 0;
  };
  const ds = [walk(x0, y0, 1, 1), walk(x1 - 1, y0, -1, 1), walk(x0, y1 - 1, 1, -1), walk(x1 - 1, y1 - 1, -1, -1)].sort((a, b) => a - b);
  const d = (ds[1] + ds[2]) / 2;
  return d <= 0.3 ? 0 : d / (1 - Math.SQRT1_2);
}

function cut(c: Ctx, g: Region) {
  const W = c.r.w;
  const minGap = Math.max(1, Math.round(W * 0.008));
  const rows = segments(profile(c, g, "row"), minGap);
  const cols = segments(profile(c, g, "col"), minGap);
  // Choose the axis that splits into more pieces (ties -> rows, reading order).
  const useRows = rows.length >= cols.length;
  const segs = useRows ? rows : cols;

  if (segs.length <= 1 || g.depth > 7) {
    // Leaf, or a panel whose inside must be re-cut against its own background.
    const tight = tighten(c, g);
    if (!tight) return;
    const [x0, y0, x1, y1] = tight;
    if ((x1 - x0) * (y1 - y0) < 6) return;
    const box = classify(c, g, x0, y0, x1, y1, g.bg);
    c.boxes.push(box);
    if ((box.kind === "block" || box.kind === "button") && g.depth < 7 && (x1 - x0) > 8 && (y1 - y0) > 8) {
      const inner: Region = { x0: x0 + 1, y0: y0 + 1, x1: x1 - 1, y1: y1 - 1, bg: regionBg(c, { x0, y0, x1, y1, bg: g.bg, depth: 0 }), depth: g.depth + 1 };
      const innerRows = segments(profile(c, inner, "row"), minGap);
      if (innerRows.length >= 1) cut(c, inner);
    }
    return;
  }
  // record gaps for the spacing scale
  for (let i = 1; i < segs.length; i++) (useRows ? c.gapsV : c.gapsH).push(segs[i][0] - segs[i - 1][1]);
  if (!useRows && g.depth <= 3) c.rows.push({ y: g.y0, xs: segs.map(([a, b]) => [g.x0 + a, g.x0 + b]) });
  for (const [a, b] of segs) {
    const sub: Region = useRows
      ? { x0: g.x0, x1: g.x1, y0: g.y0 + a, y1: g.y0 + b, bg: g.bg, depth: g.depth + 1 }
      : { x0: g.x0 + a, x1: g.x0 + b, y0: g.y0, y1: g.y1, bg: g.bg, depth: g.depth + 1 };
    cut(c, sub);
  }
}

function tighten(c: Ctx, g: Region): [number, number, number, number] | null {
  let x0 = g.x1, y0 = g.y1, x1 = g.x0, y1 = g.y0;
  for (let y = g.y0; y < g.y1; y++)
    for (let x = g.x0; x < g.x1; x++)
      if (isFg(c, x, y, g.bg)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < x0) return null;
  return [x0, y0, x1 + 1, y1 + 1];
}

function clusterValues(vals: number[], tol = 0.18) {
  const s = [...vals].filter((v) => v > 0).sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of s) {
    const last = out[out.length - 1];
    if (last && v / last < 1 + tol) continue;
    out.push(v);
  }
  return out;
}

export function structurePass(r: Raster): StructurePass {
  const W = r.w, H = r.h;
  const lab = new Float32Array(W * H * 3);
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    const l = rgbToOklab(r.data[p], r.data[p + 1], r.data[p + 2]);
    lab[i * 3] = l[0]; lab[i * 3 + 1] = l[1]; lab[i * 3 + 2] = l[2];
  }
  const L = luma(r);
  const edge = sobel(L, W, H);
  const c: Ctx = { r, lab, edge, boxes: [], gapsH: [], gapsV: [], rows: [] };
  const root: Region = { x0: 0, y0: 0, x1: W, y1: H, bg: [0, 0, 0], depth: 0 };
  root.bg = regionBg(c, root);
  cut(c, root);
  // Drop the giant leaf if the whole frame came back as one box (e.g. a photo).
  const boxes: Box[] = [];
  for (const b of c.boxes) {
    if (b.w * b.h <= 0.00012) continue;
    const dup = boxes.some((o) => Math.abs(o.x - b.x) < 0.01 && Math.abs(o.y - b.y) < 0.01 && Math.abs(o.w - b.w) < 0.015 && Math.abs(o.h - b.h) < 0.015);
    if (!dup) boxes.push(b);
    if (boxes.length >= 220) break;
  }

  // ---- metrics
  let es = 0, fg = 0;
  for (let i = 0; i < W * H; i++) { es += edge[i]; if (deltaE([lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]], root.bg) > FG_DE) fg++; }
  let sym = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W >> 1; x++) sym += Math.abs(L[y * W + x] - L[y * W + W - 1 - x]);
  const symmetry = 1 - Math.min(1, (sym / (H * (W >> 1))) * 4);

  // Columns from the widest horizontal split of similar-width siblings.
  let columns = 1, colConf = 0.4, gutter = 0;
  for (const row of c.rows) {
    const widths = row.xs.map(([a, b]) => b - a);
    const mean = widths.reduce((s, v) => s + v, 0) / widths.length;
    const even = widths.every((w) => Math.abs(w - mean) / mean < 0.25);
    if (row.xs.length > columns && row.xs.length <= 12 && even) {
      columns = row.xs.length; colConf = 0.55 + Math.min(0.35, row.xs.length * 0.06);
      const gaps = row.xs.slice(1).map(([a], i) => a - row.xs[i][1]);
      gutter = gaps.reduce((s, v) => s + v, 0) / gaps.length / W;
    }
  }
  const content = boxes.length ? boxes : [{ x: 0, y: 0, w: 1, h: 1 } as Box];
  const margin = Math.max(0, Math.min(...content.map((b) => b.x)));

  const toPx = (v: number) => Math.round((v / W) * NOMINAL);
  const scale = clusterValues([...c.gapsH, ...c.gapsV].map(toPx).filter((v) => v >= 2 && v <= 320)).slice(0, 10);
  let baseUnit = 8, baseConf = 0.3;
  for (const u of [4, 8, 6, 5]) {
    if (!scale.length) break;
    const err = scale.reduce((s, v) => s + Math.abs(v / u - Math.round(v / u)), 0) / scale.length;
    const conf = 1 - err * 2;
    if (conf > baseConf + 0.05) { baseConf = conf; baseUnit = u; }
  }
  // Ignore circles/pills (radius ≈ half the short side): they say nothing about the card radius.
  const radii = boxes
    .filter((b) => (b.kind === "block" || b.kind === "button") && b.radius > 0 && b.radius * W < 0.42 * Math.min(b.w * W, b.h * H))
    .map((b) => b.radius * NOMINAL);
  radii.sort((a, b) => a - b);
  const radius = radii.length ? radii[radii.length >> 1] : 0;

  return {
    aspect: W / H,
    columns: { value: columns, confidence: +colConf.toFixed(2), source: "measured" },
    margin: +margin.toFixed(3),
    gutter: +gutter.toFixed(3),
    spacingScale: scale.map((v) => Math.max(baseUnit, Math.round(v / baseUnit) * baseUnit)).filter((v, i, a) => a.indexOf(v) === i),
    baseUnit: { value: baseUnit, confidence: +Math.max(0.2, Math.min(0.95, baseConf)).toFixed(2), source: "measured" },
    density: +(es / (W * H) * 4).toFixed(3),
    whitespace: +(1 - fg / (W * H)).toFixed(3),
    symmetry: +symmetry.toFixed(3),
    layout: boxes,
    components: components(boxes, c.rows.map((r) => r.xs.length), W),
    radius: { value: Math.round(radius), confidence: radii.length > 2 ? 0.7 : 0.35, source: "measured" },
  };
}

function components(boxes: Box[], rowCounts: number[], _W: number): ComponentGuess[] {
  const out: ComponentGuess[] = [];
  const top = boxes.filter((b) => b.y < 0.1 && b.h < 0.08);
  if (top.length >= 3) {
    const span = Math.max(...top.map((b) => b.x + b.w)) - Math.min(...top.map((b) => b.x));
    if (span > 0.55) out.push({ name: "nav", confidence: Math.min(0.9, 0.5 + top.length * 0.06) });
  }
  const texts = boxes.filter((b) => b.kind === "text");
  const big = [...texts].sort((a, b) => b.h / (b.lines ?? 1) - a.h / (a.lines ?? 1))[0];
  if (big && big.y < 0.55 && big.h / (big.lines ?? 1) > 0.035) out.push({ name: "hero headline", confidence: 0.72, box: [big.x, big.y, big.w, big.h] });
  const blocks = boxes.filter((b) => b.kind === "block" && b.w > 0.12 && b.h > 0.08);
  const similar = blocks.filter((a) => blocks.some((b) => b !== a && Math.abs(a.w - b.w) / a.w < 0.2 && Math.abs(a.h - b.h) / a.h < 0.25));
  if (similar.length >= 2) out.push({ name: similar.length >= 4 ? "card grid" : "cards", confidence: Math.min(0.9, 0.5 + similar.length * 0.08) });
  const varied = blocks.filter((b) => b.radius > 0.006);
  if (varied.length >= 4 && !similar.length) out.push({ name: "bento grid", confidence: 0.55 });
  const buttons = boxes.filter((b) => b.kind === "button");
  if (buttons.length) out.push({ name: buttons.length > 1 ? "CTA pair" : "CTA button", confidence: 0.62, box: [buttons[0].x, buttons[0].y, buttons[0].w, buttons[0].h] });
  const media = boxes.filter((b) => b.kind === "media" && b.w * b.h > 0.04);
  if (media.length) out.push({ name: media.length > 2 ? "media gallery" : "hero media", confidence: 0.6 });
  if (boxes.some((b) => b.y > 0.88 && b.kind === "text") && boxes.length > 8) out.push({ name: "footer", confidence: 0.45 });
  if (Math.max(0, ...rowCounts) >= 3 && !out.some((c) => c.name.includes("card"))) out.push({ name: "feature row", confidence: 0.5 });
  return out;
}
