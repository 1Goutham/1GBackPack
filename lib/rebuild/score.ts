import { deltaE, hexToLab, rgbToOklab } from "../color";
import { downscale, luma, type Raster } from "../perception/raster";

export interface Score { total: number; ssim: number; palette: number; paletteDE: number; layout: number; tiles: Float32Array; tw: number; th: number }

const SIZE = 160;

/** Mean SSIM over 8×8 windows on luma (Wang et al. 2004 constants). */
export function ssim(a: Float32Array, b: Float32Array, w: number, h: number) {
  const C1 = 0.01 ** 2, C2 = 0.03 ** 2, k = 8;
  let s = 0, n = 0;
  for (let y = 0; y + k <= h; y += 4)
    for (let x = 0; x + k <= w; x += 4) {
      let ma = 0, mb = 0;
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const p = (y + j) * w + x + i; ma += a[p]; mb += b[p]; }
      ma /= k * k; mb /= k * k;
      let va = 0, vb = 0, cov = 0;
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
        const p = (y + j) * w + x + i;
        const da = a[p] - ma, db = b[p] - mb;
        va += da * da; vb += db * db; cov += da * db;
      }
      va /= k * k - 1; vb /= k * k - 1; cov /= k * k - 1;
      s += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      n++;
    }
  return n ? s / n : 0;
}

/** Compare a rebuild render against the source. Separate metrics so repair knows what to fix. */
export function compare(src: Raster, out: Raster, bgHex: string): Score {
  const a = downscale(src, SIZE), b0 = downscale(out, SIZE);
  // force identical dims
  const b = b0.h === a.h ? b0 : { ...b0, h: a.h, data: b0.data.slice(0, a.w * a.h * 4) };
  const w = a.w, h = Math.min(a.h, b0.h);
  const la = luma(a), lb = luma(b);
  const S = Math.max(0, ssim(la, lb, w, h));

  // Palette distance: mean ΔE_ok between cell colours (16px cells), reported ×100.
  const cell = 8, tw = Math.ceil(w / cell), th = Math.ceil(h / cell);
  const tiles = new Float32Array(tw * th);
  let de = 0, n = 0;
  const bg = hexToLab(bgHex);
  let inter = 0, uni = 0;
  for (let ty = 0; ty < th; ty++)
    for (let tx = 0; tx < tw; tx++) {
      const A = [0, 0, 0], B = [0, 0, 0]; let c = 0, err = 0;
      for (let y = ty * cell; y < Math.min(h, (ty + 1) * cell); y++)
        for (let x = tx * cell; x < Math.min(w, (tx + 1) * cell); x++) {
          const p = (y * w + x) * 4;
          const pa = rgbToOklab(a.data[p], a.data[p + 1], a.data[p + 2]);
          const pb = rgbToOklab(b.data[p], b.data[p + 1], b.data[p + 2]);
          A[0] += pa[0]; A[1] += pa[1]; A[2] += pa[2]; B[0] += pb[0]; B[1] += pb[1]; B[2] += pb[2]; c++;
          err += deltaE(pa, pb);
          const fa = deltaE(pa, bg) > 0.06, fb = deltaE(pb, bg) > 0.06;
          if (fa && fb) inter++;
          if (fa || fb) uni++;
        }
      if (!c) continue;
      const d = deltaE([A[0] / c, A[1] / c, A[2] / c], [B[0] / c, B[1] / c, B[2] / c]);
      de += d; n++;
      tiles[ty * tw + tx] = err / c;
    }
  const paletteDE = (de / Math.max(1, n)) * 100;
  const palette = Math.max(0, 1 - paletteDE / 20);
  void inter; void uni;
  const layout = cellIoU(a, b, w, h, bg);
  const total = 0.5 * S + 0.25 * palette + 0.25 * layout;
  return { total, ssim: S, palette, paletteDE, layout, tiles, tw, th };
}

/** Per-pixel error heatmap for the diff overlay (RGBA, transparent where equal). */
export function diffOverlay(src: Raster, out: Raster, w = 480): Raster {
  const a = downscale(src, w), b = downscale(out, w);
  const h = Math.min(a.h, b.h);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const d = deltaE(rgbToOklab(a.data[p], a.data[p + 1], a.data[p + 2]), rgbToOklab(b.data[p], b.data[p + 1], b.data[p + 2]));
    const t = Math.min(1, d / 0.25);
    data[p] = 255; data[p + 1] = Math.round(80 * (1 - t)); data[p + 2] = 60; data[p + 3] = Math.round(t * 220);
  }
  return { w, h, data };
}

/** Layout overlap: IoU of occupied 4×4 cells (a cell is occupied if >12% of it differs from bg).
 *  Cell-level so a skeleton text line overlaps the glyph run it stands for. */
function cellIoU(a: Raster, b: Raster, w: number, h: number, bg: [number, number, number]) {
  const k = 4;
  let inter = 0, uni = 0;
  for (let cy = 0; cy + k <= h; cy += k)
    for (let cx = 0; cx + k <= w; cx += k) {
      let fa = 0, fb = 0;
      for (let y = cy; y < cy + k; y++)
        for (let x = cx; x < cx + k; x++) {
          const p = (y * w + x) * 4;
          if (deltaE(rgbToOklab(a.data[p], a.data[p + 1], a.data[p + 2]), bg) > 0.04) fa++;
          if (deltaE(rgbToOklab(b.data[p], b.data[p + 1], b.data[p + 2]), bg) > 0.04) fb++;
        }
      const A = fa > k * k * 0.12, B = fb > k * k * 0.12;
      if (A && B) inter++;
      if (A || B) uni++;
    }
  return uni ? inter / uni : 1;
}
