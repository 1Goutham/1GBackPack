// Minimal raster type shared by every pass. Pure: works in the browser and in Node.
export interface Raster { w: number; h: number; data: Uint8ClampedArray }

export function luma(r: Raster): Float32Array {
  const out = new Float32Array(r.w * r.h);
  for (let i = 0, p = 0; i < out.length; i++, p += 4)
    out[i] = (0.299 * r.data[p] + 0.587 * r.data[p + 1] + 0.114 * r.data[p + 2]) / 255;
  return out;
}

/** Box-filter downscale to a target width (keeps aspect). */
export function downscale(r: Raster, tw: number): Raster {
  if (r.w <= tw) return r;
  const th = Math.max(1, Math.round((r.h * tw) / r.w));
  const out = new Uint8ClampedArray(tw * th * 4);
  const sx = r.w / tw, sy = r.h / th;
  for (let y = 0; y < th; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < tw; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let R = 0, G = 0, B = 0, n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const p = (yy * r.w + xx) * 4;
          R += r.data[p]; G += r.data[p + 1]; B += r.data[p + 2]; n++;
        }
      const q = (y * tw + x) * 4;
      out[q] = R / n; out[q + 1] = G / n; out[q + 2] = B / n; out[q + 3] = 255;
    }
  }
  return { w: tw, h: th, data: out };
}

/** Sobel gradient magnitude, normalised 0..1. */
export function sobel(l: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -l[i - w - 1] - 2 * l[i - 1] - l[i + w - 1] + l[i - w + 1] + 2 * l[i + 1] + l[i + w + 1];
      const gy = -l[i - w - 1] - 2 * l[i - w] - l[i - w + 1] + l[i + w - 1] + 2 * l[i + w] + l[i + w + 1];
      out[i] = Math.min(1, Math.hypot(gx, gy) / 4);
    }
  return out;
}

export function meanColor(r: Raster, x0: number, y0: number, x1: number, y1: number): [number, number, number] {
  let R = 0, G = 0, B = 0, n = 0;
  const xa = Math.max(0, Math.floor(x0)), xb = Math.min(r.w, Math.ceil(x1));
  const ya = Math.max(0, Math.floor(y0)), yb = Math.min(r.h, Math.ceil(y1));
  for (let y = ya; y < yb; y++)
    for (let x = xa; x < xb; x++) {
      const p = (y * r.w + x) * 4;
      R += r.data[p]; G += r.data[p + 1]; B += r.data[p + 2]; n++;
    }
  if (!n) return [0, 0, 0];
  return [Math.round(R / n), Math.round(G / n), Math.round(B / n)];
}

/** Deterministic PRNG so digests are reproducible (same media -> same genome). */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return ((s >>> 0) % 1e9) / 1e9;
  };
}
