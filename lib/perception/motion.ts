import type { MotionCurve, MotionPass } from "../types";
import { luma, type Raster } from "./raster";

export interface Frame { t: number; r: Raster } // t in ms

// ---------- cubic-bezier maths ----------
function bez(t: number, p1: number, p2: number) {
  const u = 1 - t;
  return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t;
}
function bezD(t: number, p1: number, p2: number) {
  const u = 1 - t;
  return 3 * u * u * p1 + 6 * u * t * (p2 - p1) + 3 * t * t * (1 - p2);
}
/** y for a given x on cubic-bezier(x1,y1,x2,y2), as CSS evaluates it. */
export function bezierY(x: number, [x1, y1, x2, y2]: [number, number, number, number]) {
  let t = x;
  for (let i = 0; i < 8; i++) {
    const d = bezD(t, x1, x2);
    if (Math.abs(d) < 1e-6) break;
    t -= (bez(t, x1, x2) - x) / d;
    t = Math.max(0, Math.min(1, t));
  }
  // bisection fallback for robustness
  let lo = 0, hi = 1;
  if (Math.abs(bez(t, x1, x2) - x) > 1e-3) {
    for (let i = 0; i < 30; i++) { t = (lo + hi) / 2; if (bez(t, x1, x2) < x) lo = t; else hi = t; }
  }
  return bez(t, y1, y2);
}

export const NAMED_EASINGS: [string, [number, number, number, number]][] = [
  ["linear", [0, 0, 1, 1]],
  ["ease", [0.25, 0.1, 0.25, 1]],
  ["ease-in", [0.42, 0, 1, 1]],
  ["ease-out", [0, 0, 0.58, 1]],
  ["ease-in-out", [0.42, 0, 0.58, 1]],
  ["ease-out-cubic", [0.33, 1, 0.68, 1]],
  ["ease-out-quint", [0.22, 1, 0.36, 1]],
  ["ease-out-expo", [0.16, 1, 0.3, 1]],
  ["ease-in-out-cubic", [0.65, 0, 0.35, 1]],
  ["ease-in-out-expo", [0.87, 0, 0.13, 1]],
  ["back-out (spring overshoot)", [0.34, 1.56, 0.64, 1]],
];

function curveErr(samples: number[], p: [number, number, number, number]) {
  let s = 0;
  const n = samples.length;
  for (let i = 0; i < n; i++) {
    const d = bezierY(i / (n - 1), p) - samples[i];
    s += d * d;
  }
  return Math.sqrt(s / n);
}

/** Least-squares fit of a cubic-bezier to normalised progress samples: grid then coordinate descent. */
export function fitBezier(samples: number[]): { p: [number, number, number, number]; err: number } {
  let best: [number, number, number, number] = [0.25, 0.1, 0.25, 1], be = Infinity;
  for (const [, p] of NAMED_EASINGS) { const e = curveErr(samples, p); if (e < be) { be = e; best = p; } }
  for (let x1 = 0; x1 <= 1; x1 += 0.125)
    for (let x2 = 0; x2 <= 1; x2 += 0.125)
      for (let y1 = -0.25; y1 <= 1.5; y1 += 0.25)
        for (let y2 = 0; y2 <= 1.25; y2 += 0.25) {
          const p: [number, number, number, number] = [x1, y1, x2, y2];
          const e = curveErr(samples, p);
          if (e < be) { be = e; best = p; }
        }
  let step = 0.06;
  while (step > 0.004) {
    let improved = false;
    for (let k = 0; k < 4; k++)
      for (const s of [-step, step]) {
        const p = [...best] as [number, number, number, number];
        p[k] += s;
        if (k === 0 || k === 2) p[k] = Math.max(0, Math.min(1, p[k]));
        const e = curveErr(samples, p);
        if (e < be - 1e-6) { be = e; best = p; improved = true; }
      }
    if (!improved) step /= 2;
  }
  return { p: best.map((v) => +v.toFixed(2)) as [number, number, number, number], err: be };
}

function nearestNamed(p: [number, number, number, number]) {
  const xs = Array.from({ length: 21 }, (_, i) => i / 20);
  let name = "custom", bd = Infinity;
  for (const [n, q] of NAMED_EASINGS) {
    const d = Math.sqrt(xs.reduce((s, x) => s + (bezierY(x, p) - bezierY(x, q)) ** 2, 0) / xs.length);
    if (d < bd) { bd = d; name = n; }
  }
  return bd < 0.06 ? name : `custom (closest: ${name})`;
}

// ---------- frame analysis ----------
export function motionPass(frames: Frame[], durationMs: number): MotionPass {
  if (frames.length < 3) return { durationMs, fps: 0, scenes: [], curves: [], energy: [], confidence: 0.2 };
  const w = frames[0].r.w, h = frames[0].r.h;
  const L = frames.map((f) => luma(f.r));
  const fps = (frames.length - 1) / ((frames[frames.length - 1].t - frames[0].t) / 1000 || 1);
  const diff: number[] = [0];
  for (let i = 1; i < L.length; i++) {
    let s = 0;
    for (let k = 0; k < L[i].length; k++) s += Math.abs(L[i][k] - L[i - 1][k]);
    diff.push(s / L[i].length);
  }
  const sorted = [...diff].sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];

  // Scene cuts: isolated spikes far above typical motion.
  const cuts: number[] = [0];
  for (let i = 1; i < diff.length; i++) {
    const prev = diff[i - 1], next = diff[i + 1] ?? 0;
    if (diff[i] > Math.max(0.1, median * 6) && diff[i] > prev * 2.5 && diff[i] > next * 2.5) cuts.push(i);
  }
  const scenes = cuts.map((c, k) => ({ start_ms: Math.round(frames[c].t), end_ms: Math.round(frames[(cuts[k + 1] ?? frames.length) - 1].t) }));

  // Per-frame global energy (for the timeline plot).
  const vel: number[] = diff.map((d, i) => (cuts.includes(i) ? 0 : d));

  // Regions that move: connected components of each scene's activity map. Each region is
  // tracked separately, so overlapping staggered elements become separate curves.
  const curves: MotionCurve[] = [];
  for (let sc = 0; sc < cuts.length; sc++) {
    const a = cuts[sc], b = (cuts[sc + 1] ?? frames.length) - 1;
    if (b - a < 3) continue;
    for (const comp of movingRegions(L.slice(a, b + 1), w, h)) {
      const c = trackRegion(L.slice(a, b + 1), frames.slice(a, b + 1).map((f) => f.t), w, comp);
      if (c) curves.push(c);
    }
  }
  curves.sort((x, y) => x.start_ms - y.start_ms);
  curves.forEach((c, i) => (c.target = `element ${i + 1} (${c.target})`));

  // Stagger: consecutive events starting close together with similar durations.
  for (let k = 1; k < curves.length; k++) {
    const gap = curves[k].start_ms - curves[k - 1].start_ms;
    if (gap > 0 && gap < 260 && Math.abs(curves[k].duration_ms - curves[k - 1].duration_ms) < 220) {
      curves[k].stagger_ms = gap;
      curves[k - 1].stagger_ms = curves[k - 1].stagger_ms || gap;
    }
  }
  for (const c of scenes.slice(1)) curves.push({
    target: "scene", property: "cut", easing: "steps(1)", bezier: [0, 0, 1, 1], named: "hard cut",
    duration_ms: 0, start_ms: c.start_ms, stagger_ms: 0, fit_error: 0, direction: "",
  });
  curves.sort((a, b) => a.start_ms - b.start_ms);
  const fitted = curves.filter((c) => c.property !== "cut");
  const meanErr = fitted.length ? fitted.reduce((s, c) => s + c.fit_error, 0) / fitted.length : 0.2;
  return {
    durationMs: Math.round(durationMs),
    fps: +fps.toFixed(1),
    scenes,
    curves: curves.slice(0, 40),
    energy: vel.map((v) => +v.toFixed(4)),
    confidence: +Math.max(0.2, Math.min(0.9, 0.9 - meanErr * 4 - (fps < 12 ? 0.15 : 0))).toFixed(2),
  };
}

interface Region { x0: number; y0: number; x1: number; y1: number; area: number }

/** Activity map → threshold → 4-connected components (merged when their boxes overlap). */
function movingRegions(L: Float32Array[], w: number, h: number): Region[] {
  const act = new Float32Array(w * h);
  for (let i = 1; i < L.length; i++) for (let k = 0; k < act.length; k++) act[k] += Math.abs(L[i][k] - L[i - 1][k]);
  const sorted = [...act].sort((x, y) => x - y);
  const p99 = sorted[Math.floor(sorted.length * 0.995)] || 0;
  if (p99 < 0.05) return [];
  const thr = Math.max(0.04, p99 * 0.18);
  const on = new Uint8Array(w * h);
  for (let k = 0; k < act.length; k++) if (act[k] > thr) on[k] = 1;
  const seen = new Uint8Array(w * h);
  const regions: Region[] = [];
  for (let k = 0; k < on.length; k++) {
    if (!on[k] || seen[k]) continue;
    const stack = [k]; seen[k] = 1;
    const r: Region = { x0: w, y0: h, x1: 0, y1: 0, area: 0 };
    while (stack.length) {
      const q = stack.pop()!, x = q % w, y = (q / w) | 0;
      r.area++; r.x0 = Math.min(r.x0, x); r.x1 = Math.max(r.x1, x + 1); r.y0 = Math.min(r.y0, y); r.y1 = Math.max(r.y1, y + 1);
      for (const n of [q - 1, q + 1, q - w, q + w]) {
        if (n < 0 || n >= on.length || seen[n] || !on[n]) continue;
        if ((n === q - 1 && x === 0) || (n === q + 1 && x === w - 1)) continue;
        seen[n] = 1; stack.push(n);
      }
    }
    if (r.area > w * h * 0.004) regions.push(r);
  }
  // merge overlapping boxes
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < regions.length && !merged; i++)
      for (let j = i + 1; j < regions.length && !merged; j++) {
        const A = regions[i], B = regions[j];
        if (A.x0 <= B.x1 && B.x0 <= A.x1 && A.y0 <= B.y1 && B.y0 <= A.y1) {
          regions[i] = { x0: Math.min(A.x0, B.x0), y0: Math.min(A.y0, B.y0), x1: Math.max(A.x1, B.x1), y1: Math.max(A.y1, B.y1), area: A.area + B.area };
          regions.splice(j, 1); merged = true;
        }
      }
  }
  return regions.sort((a, b) => b.area - a.area).slice(0, 8);
}

/**
 * Progress = 1 − distance-to-final-state, which works for transform, opacity and colour alike.
 * Then a joint least-squares fit over duration T and cubic-bezier.
 */
function trackRegion(L: Float32Array[], t: number[], w: number, r: Region): MotionCurve | null {
  const n = L.length, last = L[n - 1];
  const D = L.map((f) => {
    let s = 0;
    for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) { const k = y * w + x; s += Math.abs(f[k] - last[k]); }
    return s / ((r.x1 - r.x0) * (r.y1 - r.y0));
  });
  const D0 = Math.max(...D);
  if (D0 < 0.01) return null;
  const peak = D.indexOf(D0);
  // start: last frame at (near) peak distance before it starts falling
  let s = peak;
  while (s + 1 < n && D[s + 1] > D0 * 0.97) s++;
  let e = s + 1;
  while (e < n - 1 && D[e] > D0 * 0.01) e++;
  if (e - s < 2) return null;
  // Ink-weighted centroid relative to the scene's first frame (the background before entry).
  const bg = L[0];
  const cen = L.map((f) => {
    let sx = 0, sy = 0, m = 0;
    for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) { const k = y * w + x; const d = Math.abs(f[k] - bg[k]); sx += x * d; sy += y * d; m += d; }
    return { x: sx / (m || 1), y: sy / (m || 1), m };
  });
  const endC = cen[n - 1];
  // Noise floor (compression artefacts) from the quietest early frames, subtracted from mass.
  const base = [...cen.slice(0, Math.max(3, s + 1)).map((c) => c.m)].sort((a, b) => a - b)[0] ?? 0;
  const massP = (k: number) => Math.max(0, Math.min(1, (cen[k].m - base) / Math.max(1e-6, endC.m - base)));
  const visible = (k: number) => massP(k) > 0.06;
  const firstVis = cen.findIndex((_, k) => k >= s && visible(k));
  const startC = cen[Math.max(s, firstVis)];
  const dx = endC.x - startC.x, dy = endC.y - startC.y;
  const travel = Math.hypot(dx, dy);
  const moved = travel > 0.8;
  const faded = massP(s) < 0.5;
  // Progress: position along the travel axis when it moves (exact for transforms); otherwise
  // 1 − distance-to-final (works for opacity / colour).
  const prog = (k: number) => {
    // Fading in: ink mass relative to the final frame is exactly linear in opacity.
    if (faded) return massP(k);
    if (moved) {
      if (!visible(k)) return 0;
      const c = cen[k];
      return Math.max(0, Math.min(1, ((c.x - startC.x) * dx + (c.y - startC.y) * dy) / (travel * travel)));
    }
    return Math.max(0, Math.min(1, 1 - D[k] / D[s]));
  };
  // When the element starts invisible and moving, the true start is one frame before it shows.
  // Onset = last frame still at the noise floor before progress clearly starts (> 3%).
  const s0 = faded ? Math.max(0, cen.findIndex((_, k) => massP(k) > 0.03) - 1) : s;
  const tStart = t[s0], tEnd = t[Math.min(n - 1, e + 3)];
  const pts: { t: number; p: number }[] = [];
  for (let k = s0; k < n && t[k] <= tEnd + 400; k++) pts.push({ t: t[k] - tStart, p: prog(k) });
  // Joint least-squares fit of duration T and the curve, scored on the raw samples including the
  // settled tail (which must stay at 1). Ease-out tails are asymptotic, so no "shortest" bias.
  // The true start lies somewhere inside the first frame interval: search a sub-frame offset too.
  const frameDt = pts.length > 1 ? pts[1].t - pts[0].t : 40;
  const shifted = (o: number) => [{ t: 0, p: 0 }, ...pts.filter((q) => q.t - o > 0).map((q) => ({ t: q.t - o, p: q.p }))];
  let best = { T: 0, o: 0, p: [0.25, 0.1, 0.25, 1] as [number, number, number, number], err: Infinity, pts };
  for (let o = 0; o <= frameDt * 1.01; o += frameDt / 4) {
    const P = shifted(o);
    const t95 = (P.find((q) => q.p >= 0.95) ?? P[P.length - 1]).t || 1;
    const rawErr = (T: number, bz: [number, number, number, number]) => {
      let acc = 0;
      for (const q of P) { const y = q.t >= T ? 1 : bezierY(q.t / T, bz); acc += (y - q.p) ** 2; }
      return Math.sqrt(acc / P.length);
    };
    for (let T = t95 * 0.9; T <= t95 * 2.8; T *= 1.06) {
      const f = fitBezier(Array.from({ length: 24 }, (_, i) => interp(P, (i / 23) * T)));
      const err = rawErr(T, f.p);
      if (err < best.err) best = { T, o, p: f.p, err, pts: P };
    }
  }
  // Prior: production motion mostly uses standard curves. If a named easing (with its own best
  // duration) explains the samples almost as well, prefer it — this resolves the duration/shape
  // ambiguity of asymptotic ease-out tails.
  {
    let snap: typeof best | null = null;
    for (let o = 0; o <= frameDt * 1.01; o += frameDt / 4) {
      const P = shifted(o);
      const t95 = (P.find((q) => q.p >= 0.95) ?? P[P.length - 1]).t || 1;
      for (const [, bz] of NAMED_EASINGS) {
        for (let T = t95 * 0.9; T <= t95 * 2.8; T *= 1.03) {
          let acc = 0;
          for (const q of P) { const y = q.t >= T ? 1 : bezierY(q.t / T, bz); acc += (y - q.p) ** 2; }
          const err = Math.sqrt(acc / P.length);
          if (!snap || err < snap.err) snap = { T, o, p: bz, err, pts: P };
        }
      }
    }
    if (snap && snap.err <= best.err * 1.35 + 0.004) best = snap;
  }
  const tFit = tStart + best.o;
  const samples = Array.from({ length: 24 }, (_, i) => +interp(best.pts, (i / 23) * best.T).toFixed(3));

  const dir = !moved ? "in place" : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "→ right" : "← left") : dy > 0 ? "↓ down" : "↑ up";
  const where = `${Math.round(((r.x0 + r.x1) / 2 / w) * 100)}%,${Math.round(((r.y0 + r.y1) / 2 / (L[0].length / w)) * 100)}%`;
  return {
    target: where,
    property: moved && faded ? "transform+opacity" : moved ? "transform" : "opacity",
    easing: `cubic-bezier(${best.p.join(",")})`,
    bezier: best.p,
    named: nearestNamed(best.p),
    duration_ms: Math.round(best.T),
    start_ms: Math.round(tFit),
    stagger_ms: 0,
    fit_error: +best.err.toFixed(3),
    direction: dir,
    samples,
  };
}

function interp(pts: { t: number; p: number }[], t: number) {
  if (t <= pts[0].t) return pts[0].p;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].t >= t) {
      const a = pts[i - 1], b = pts[i];
      return a.p + (b.p - a.p) * ((t - a.t) / (b.t - a.t || 1));
    }
  }
  return pts[pts.length - 1].p;
}
