import { colourName, contrastRatio, deltaE, labToLch, oklabToRgb, rgbToHex, rgbToOklab, type Lab } from "../color";
import type { ColourPass, Swatch } from "../types";
import { meanColor, rng, type Raster } from "./raster";

/** k-means++ in OKLab on a pixel sample. Deterministic. */
function kmeans(points: Lab[], k: number, iters = 14) {
  const rand = rng(points.length * 7919 + k);
  const centers: Lab[] = [points[Math.floor(rand() * points.length)]];
  const d2 = new Float64Array(points.length);
  while (centers.length < k) {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
      let m = Infinity;
      for (const c of centers) m = Math.min(m, deltaE(points[i], c) ** 2);
      d2[i] = m; sum += m;
    }
    if (sum === 0) break;
    let t = rand() * sum, j = 0;
    while (t > d2[j] && j < points.length - 1) t -= d2[j++];
    centers.push(points[j]);
  }
  const assign = new Int32Array(points.length);
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < points.length; i++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = deltaE(points[i], centers[c]);
        if (d < bd) { bd = d; best = c; }
      }
      assign[i] = best;
    }
    const acc = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < points.length; i++) {
      const a = acc[assign[i]];
      a[0] += points[i][0]; a[1] += points[i][1]; a[2] += points[i][2]; a[3]++;
    }
    acc.forEach((a, c) => { if (a[3]) centers[c] = [a[0] / a[3], a[1] / a[3], a[2] / a[3]]; });
  }
  const counts = new Array(centers.length).fill(0);
  for (let i = 0; i < points.length; i++) counts[assign[i]]++;
  return { centers, counts };
}

export function colourPass(r: Raster): ColourPass {
  // Sample ~6000 pixels on a jittered grid.
  const step = Math.max(1, Math.floor(Math.sqrt((r.w * r.h) / 6000)));
  const pts: Lab[] = [];
  for (let y = 0; y < r.h; y += step)
    for (let x = 0; x < r.w; x += step) {
      const p = (y * r.w + x) * 4;
      pts.push(rgbToOklab(r.data[p], r.data[p + 1], r.data[p + 2]));
    }
  const { centers, counts } = kmeans(pts, 11);

  // Merge near-duplicates (ΔE_ok < 0.045 ≈ just noticeable at UI scale).
  const merged: { lab: Lab; n: number }[] = [];
  centers.map((c, i) => ({ lab: c, n: counts[i] })).sort((a, b) => b.n - a.n).forEach((c) => {
    const hit = merged.find((m) => deltaE(m.lab, c.lab) < 0.04);
    if (hit) {
      const t = c.n / (hit.n + c.n);
      hit.lab = [hit.lab[0] + (c.lab[0] - hit.lab[0]) * t, hit.lab[1] + (c.lab[1] - hit.lab[1]) * t, hit.lab[2] + (c.lab[2] - hit.lab[2]) * t];
      hit.n += c.n;
    } else if (c.n > 0) merged.push({ ...c });
  });
  const total = pts.length;
  const palette: Swatch[] = merged
    .filter((m) => m.n / total > 0.004)
    .map((m) => {
      const hex = rgbToHex(oklabToRgb(m.lab));
      return { oklch: labToLch(m.lab), hex, weight: m.n / total, name: colourName(hex) };
    });

  // Background: dominant colour of the outer border, snapped to the palette.
  const bw = Math.max(2, Math.round(r.w * 0.03));
  const borderLab = rgbToOklab(...avg([
    meanColor(r, 0, 0, r.w, bw), meanColor(r, 0, r.h - bw, r.w, r.h),
    meanColor(r, 0, 0, bw, r.h), meanColor(r, r.w - bw, 0, r.w, r.h),
  ]));
  const nearest = (lab: Lab) => palette.reduce((b, s) => (dist(s, lab) < dist(b, lab) ? s : b), palette[0]);
  const bg = nearest(borderLab) ?? palette[0];
  const others = palette.filter((s) => s !== bg);
  const text = [...palette].sort((a, b) => contrastRatio(b.hex, bg.hex) - contrastRatio(a.hex, bg.hex))
    .find((s) => s !== bg && s.weight > 0.008) ?? others[0] ?? bg;
  const accent = [...others].filter((s) => s !== text).sort((a, b) => b.oklch[1] * Math.sqrt(b.weight) - a.oklch[1] * Math.sqrt(a.weight))[0] ?? text;
  const surface = others.filter((s) => s !== text && s !== accent)
    .sort((a, b) => Math.abs(a.oklch[0] - bg.oklch[0]) - Math.abs(b.oklch[0] - bg.oklch[0]))[0] ?? bg;
  const muted = others.find((s) => s !== text && s !== accent && s !== surface);

  const contrast = ([[text.hex, bg.hex], [accent.hex, bg.hex], [text.hex, surface.hex]] as [string, string][])
    .map((pair) => { const ratio = contrastRatio(pair[0], pair[1]); return { pair, ratio: +ratio.toFixed(2), aa: ratio >= 4.5 }; });

  // Gradient: compare corner patches. A large, smooth difference in the bg reads as a gradient.
  const cs = Math.max(2, Math.round(Math.min(r.w, r.h) * 0.12));
  const rects: [number, number, number, number][] = [[0, 0, cs, cs], [r.w - cs, 0, r.w, cs], [0, r.h - cs, cs, r.h], [r.w - cs, r.h - cs, r.w, r.h]];
  const corners = rects.map((q) => rgbToOklab(...meanColor(r, ...q)));
  // Only smooth corners count: content sitting in a corner must not read as a gradient.
  const smooth = rects.map((q) => patchSpread(r, q) < 0.025);
  let gradient: ColourPass["gradient"] = null;
  const pairs: [number, number, number][] = [[0, 3, 135], [1, 2, 225], [0, 2, 180], [0, 1, 90]];
  let best = 0;
  for (const [a, b, ang] of pairs) {
    if (!smooth[a] || !smooth[b]) continue;
    const d = deltaE(corners[a], corners[b]);
    // the edge midpoint must sit between the two corners (a ramp, not two flat panels)
    const mid = rgbToOklab(...meanColor(r, (rects[a][0] + rects[b][0]) / 2, (rects[a][1] + rects[b][1]) / 2, (rects[a][2] + rects[b][2]) / 2, (rects[a][3] + rects[b][3]) / 2));
    const between = deltaE(mid, corners[a]) < d && deltaE(mid, corners[b]) < d;
    if (d > best && d > 0.07 && between) { best = d; gradient = { from: rgbToHex(oklabToRgb(corners[a])), to: rgbToHex(oklabToRgb(corners[b])), angle: ang }; }
  }

  let chroma = 0, warm = 0, cool = 0;
  for (const s of palette) {
    chroma += s.oklch[1] * s.weight;
    if (s.oklch[1] > 0.03) {
      const h = s.oklch[2];
      if (h < 100 || h > 320) warm += s.weight; else if (h > 160 && h < 300) cool += s.weight;
    }
  }
  // Confidence rises when clusters are well separated (clear palette) rather than a smear.
  const spread = palette.length > 1
    ? Math.min(1, palette.slice(1).reduce((m, s) => Math.min(m, dist(s, labOf(palette[0]))), 1) * 6)
    : 0.5;
  return {
    palette,
    roles: { bg: bg.hex, surface: surface.hex, text: text.hex, accent: accent.hex, muted: muted?.hex },
    contrast,
    gradient,
    mood: {
      dark: bg.oklch[0] < 0.45,
      temperature: warm > cool * 1.4 ? "warm" : cool > warm * 1.4 ? "cool" : "neutral",
      saturation: chroma < 0.03 ? "muted" : chroma > 0.09 ? "vivid" : "balanced",
    },
    confidence: +(0.72 + 0.25 * spread).toFixed(2),
  };
}

const avg = (cs: [number, number, number][]) =>
  [0, 1, 2].map((i) => Math.round(cs.reduce((s, c) => s + c[i], 0) / cs.length)) as [number, number, number];
const labOf = (s: Swatch): Lab => {
  const [L, C, H] = s.oklch;
  return [L, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)];
};
const dist = (s: Swatch, lab: Lab) => deltaE(labOf(s), lab);

/** Max ΔE of a patch's sub-cells from its mean: low = smooth fill. */
function patchSpread(r: Raster, [x0, y0, x1, y1]: [number, number, number, number]) {
  const m = rgbToOklab(...meanColor(r, x0, y0, x1, y1));
  let mx = 0;
  const sx = (x1 - x0) / 3, sy = (y1 - y0) / 3;
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 3; i++)
      mx = Math.max(mx, deltaE(m, rgbToOklab(...meanColor(r, x0 + i * sx, y0 + j * sy, x0 + (i + 1) * sx, y0 + (j + 1) * sy))));
  return mx;
}
