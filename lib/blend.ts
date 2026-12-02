import { contrastRatio, deltaE, hexToLab, mixHex } from "./color";
import { summarise } from "./perception/genome";
import type { Box, Genome, MotionCurve } from "./types";

export type Dim = "layout" | "colour" | "type" | "motion" | "material";
export const DIMS: Dim[] = ["layout", "colour", "type", "motion", "material"];

export interface BlendInput { genome: Genome; name: string; weights: Record<Dim, number> }

const argmax = (xs: number[]) => xs.reduce((b, v, i) => (v > xs[b] ? i : b), 0);
const norm = (ws: number[]) => { const s = ws.reduce((a, b) => a + b, 0) || 1; return ws.map((w) => w / s); };

/**
 * Merge 2–4 genomes with per-dimension weights. Layout is structural, so the heaviest source wins
 * and the others' palettes are transferred onto it by role (bg→bg, accent→accent...). Continuous
 * values (colour, scale ratio, easing curves, radius) are blended in OKLab / parameter space.
 */
export function blend(inputs: BlendInput[]): Genome {
  const L = norm(inputs.map((i) => i.weights.layout));
  const C = norm(inputs.map((i) => i.weights.colour));
  const T = norm(inputs.map((i) => i.weights.type));
  const M = norm(inputs.map((i) => i.weights.motion));
  const X = norm(inputs.map((i) => i.weights.material));
  const base = structuredClone(inputs[argmax(L)].genome);

  // ---- colour: blend each role across sources, then recolour layout boxes by role mapping
  const roles = ["bg", "surface", "text", "accent"] as const;
  const blended: Record<string, string> = {};
  for (const role of roles) {
    let hex = inputs[0].genome.colour.roles[role];
    let acc = C[0];
    for (let i = 1; i < inputs.length; i++) {
      if (C[i] <= 0) continue;
      acc += C[i];
      hex = mixHex(hex, inputs[i].genome.colour.roles[role], C[i] / acc);
    }
    blended[role] = hex;
  }
  const srcRoles = base.colour.roles;
  const mapColour = (hex: string) => {
    // nearest source role → blended role, keep relative lightness offset
    let best: (typeof roles)[number] = "bg", bd = Infinity;
    for (const role of roles) { const d = deltaE(hexToLab(hex), hexToLab(srcRoles[role])); if (d < bd) { bd = d; best = role; } }
    return bd < 0.12 ? blended[best] : mixHex(hex, blended[best], 0.7);
  };
  base.structure.layout = base.structure.layout.map((b: Box) => ({
    ...b, fill: mapColour(b.fill), border: b.border ? mapColour(b.border) : undefined, shadow: b.shadow ? mapColour(b.shadow) : undefined,
    radial: b.radial ? [mapColour(b.radial[0]), mapColour(b.radial[1])] : undefined,
  }));
  base.colour.roles = { bg: blended.bg, surface: blended.surface, text: blended.text, accent: blended.accent };
  base.colour.palette = inputs.flatMap((inp, i) => inp.genome.colour.palette.map((s) => ({ ...s, weight: s.weight * C[i] })))
    .filter((s) => s.weight > 0.01).sort((a, b) => b.weight - a.weight).slice(0, 10);
  const gradSrc = inputs[argmax(C)].genome.colour.gradient;
  base.colour.gradient = gradSrc ? { ...gradSrc, from: mapColour(gradSrc.from), to: mapColour(gradSrc.to) } : null;
  base.colour.mood = inputs[argmax(C)].genome.colour.mood;
  base.colour.contrast = ([[blended.text, blended.bg], [blended.accent, blended.bg]] as [string, string][]).map((pair) => {
    const ratio = contrastRatio(pair[0], pair[1]);
    return { pair, ratio: +ratio.toFixed(2), aa: ratio >= 4.5 };
  });

  // ---- type
  const typeSrc = inputs[argmax(T)].genome.type;
  base.type = structuredClone(typeSrc);
  base.type.scaleRatio = { ...typeSrc.scaleRatio, value: +inputs.reduce((s, inp, i) => s + inp.genome.type.scaleRatio.value * T[i], 0).toFixed(3) };

  // ---- motion: weighted average of primary curves
  const curves = inputs.map((inp) => inp.genome.motion?.curves.find((c) => c.property !== "cut"));
  if (curves.some(Boolean)) {
    const used = curves.map((c, i) => (c ? M[i] : 0));
    const W = norm(used);
    const bez = [0, 1, 2, 3].map((k) => +curves.reduce((s, c, i) => s + (c ? c.bezier[k] * W[i] : 0), 0).toFixed(3)) as [number, number, number, number];
    const dur = Math.round(curves.reduce((s, c, i) => s + (c ? c.duration_ms * W[i] : 0), 0));
    const stag = Math.round(curves.reduce((s, c, i) => s + (c ? c.stagger_ms * W[i] : 0), 0));
    const mc: MotionCurve = { target: "blended entrance", property: "transform+opacity", easing: `cubic-bezier(${bez.join(",")})`, bezier: bez, named: "blend", duration_ms: dur, start_ms: 0, stagger_ms: stag, fit_error: 0, direction: "↑ up" };
    base.motion = { durationMs: dur, fps: 0, scenes: [], curves: [mc], energy: [], confidence: 0.6 };
  }

  // ---- material: weighted mix of effect strengths, radius blend
  const mats = inputs.map((i) => i.genome.material);
  const mix = (k: "grain" | "glow" | "glass" | "shadow" | "flatness" | "outline" | "hardShadow") => +mats.reduce((s, m, i) => s + (m[k] ?? 0) * X[i], 0).toFixed(2);
  base.material = { ...base.material, grain: mix("grain"), glow: mix("glow"), glass: mix("glass"), shadow: mix("shadow"), flatness: mix("flatness"), outline: mix("outline"), hardShadow: mix("hardShadow"),
    effects: inputs.flatMap((inp, i) => inp.genome.material.effects.map((e) => ({ ...e, confidence: +(e.confidence * X[i]).toFixed(2) }))).filter((e) => e.confidence > 0.15) };
  const radius = Math.round(inputs.reduce((s, inp, i) => s + inp.genome.structure.radius.value * X[i], 0));
  const scaleR = base.structure.radius.value ? radius / base.structure.radius.value : 1;
  if (base.structure.radius.value) base.structure.layout = base.structure.layout.map((b) => ({ ...b, radius: b.radius * scaleR }));
  base.structure.radius = { value: radius, confidence: 0.6, source: "heuristic" };

  base.techniques = [...new Set(inputs.flatMap((i) => i.genome.techniques))].slice(0, 16);
  base.lineage = {
    family: { value: `Blend: ${inputs.map((i) => i.genome.lineage.family.value).filter((v, i, a) => a.indexOf(v) === i).join(" × ")}`, confidence: 1, source: "heuristic" },
    alternatives: inputs.map((i) => ({ name: i.genome.lineage.family.value, confidence: i.genome.lineage.family.confidence })),
    era: "new", nearest: inputs.map((i) => i.name),
  };
  base.stack = inputs[argmax(M)].genome.stack;
  base.createdAt = Date.now();
  base.version = 1;
  base.model = null;
  base.summary = `Blend of ${inputs.map((i) => i.name).join(", ")}. ` + summarise(base);
  return base;
}
