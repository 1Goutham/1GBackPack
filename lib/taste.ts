import { colourName } from "./color";
import { ratioName } from "./perception/typography";
import type { Reference } from "./types";

export interface TasteProfile {
  count: number;
  families: { name: string; share: number }[];
  techniques: { name: string; share: number }[];
  avoids: string[];
  darkShare: number;
  temperature: string;
  saturation: string;
  accentHues: string[];
  scaleRatio: number;
  radius: number;
  baseUnit: number;
  motion: { bezier: [number, number, number, number]; duration: number; stagger: number; character: string } | null;
  fonts: string[];
  drift: string[];
  summary: string;
}

/**
 * Learned from what you save, rebuild and reject. Each reference votes with a weight:
 * saved = 1, rebuilt = +1 per verified rebuild (max +2), rated up = +1.5, rejected = −1.5.
 */
export function tasteProfile(refs: Reference[]): TasteProfile | null {
  const rs = refs.filter((r) => r.genome && r.kind !== "blend");
  if (!rs.length) return null;
  const wOf = (r: Reference) => {
    let w = 1 + Math.min(2, (r.rebuilds ?? []).filter((b) => b.passed).length);
    if (r.rating === 1) w += 1.5;
    if (r.rating === -1) w -= 2.5;
    return w;
  };
  const pos = rs.filter((r) => wOf(r) > 0);
  const neg = rs.filter((r) => wOf(r) <= 0);
  const W = pos.reduce((s, r) => s + wOf(r), 0) || 1;
  const tally = (f: (r: Reference) => string[]) => {
    const m = new Map<string, number>();
    for (const r of pos) for (const k of f(r)) m.set(k, (m.get(k) ?? 0) + wOf(r));
    return [...m.entries()].map(([name, v]) => ({ name, share: +(v / W).toFixed(2) })).sort((a, b) => b.share - a.share);
  };
  const families = tally((r) => [r.genome!.lineage.family.value]).slice(0, 5);
  const techniques = tally((r) => r.genome!.techniques.filter((t) => t !== r.genome!.lineage.family.value)).slice(0, 10);
  const avg = (f: (r: Reference) => number) => pos.reduce((s, r) => s + f(r) * wOf(r), 0) / W;
  const darkShare = avg((r) => (r.genome!.colour.mood.dark ? 1 : 0));
  const temps = tally((r) => [r.genome!.colour.mood.temperature]);
  const sats = tally((r) => [r.genome!.colour.mood.saturation]);
  const accentHues = tally((r) => [colourName(r.genome!.colour.roles.accent).replace(/^(deep|dark|pale|light|muted) /g, "")]).slice(0, 3).map((x) => x.name);
  const fonts = tally((r) => [r.genome!.type.display.value]).slice(0, 3).map((x) => x.name);

  const curves = pos.flatMap((r) => (r.genome!.motion?.curves ?? []).filter((c) => c.property !== "cut").map((c) => ({ c, w: wOf(r) })));
  let motion: TasteProfile["motion"] = null;
  if (curves.length) {
    const cw = curves.reduce((s, x) => s + x.w, 0);
    const bez = [0, 1, 2, 3].map((k) => +(curves.reduce((s, x) => s + x.c.bezier[k] * x.w, 0) / cw).toFixed(2)) as [number, number, number, number];
    const duration = Math.round(curves.reduce((s, x) => s + x.c.duration_ms * x.w, 0) / cw);
    const stagger = Math.round(curves.reduce((s, x) => s + x.c.stagger_ms * x.w, 0) / cw);
    const character = bez[1] > 1.05 ? "spring with overshoot" : bez[0] < 0.25 && bez[1] > 0.8 ? "fast-out, soft landing (expo-like)" : bez[0] > 0.4 && bez[2] < 0.6 ? "symmetric ease-in-out" : "gentle ease";
    motion = { bezier: bez, duration, stagger, character };
  }

  // Avoids: techniques common in rejected refs but rare in kept ones, plus absent staples.
  const avoids: string[] = [];
  const keptT = new Set(techniques.filter((t) => t.share > 0.15).map((t) => t.name));
  for (const r of neg) for (const t of r.genome!.techniques) if (!keptT.has(t) && !avoids.includes(t)) avoids.push(t);
  if (!techniques.some((t) => t.name === "gradient background") && pos.length >= 4) avoids.push("gradients");
  if (!techniques.some((t) => t.name === "glow") && darkShare > 0.6 && pos.length >= 4) avoids.push("glow effects");

  // Drift: compare older half vs newer half.
  const drift: string[] = [];
  if (pos.length >= 6) {
    const sorted = [...pos].sort((a, b) => a.provenance.capturedAt - b.provenance.capturedAt);
    const half = Math.floor(sorted.length / 2);
    const fam = (xs: Reference[]) => { const m = new Map<string, number>(); xs.forEach((r) => m.set(r.genome!.lineage.family.value, (m.get(r.genome!.lineage.family.value) ?? 0) + 1)); return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]; };
    const a = fam(sorted.slice(0, half)), b = fam(sorted.slice(half));
    if (a && b && a !== b) drift.push(`Moving from ${a} toward ${b}.`);
    const dk = (xs: Reference[]) => xs.filter((r) => r.genome!.colour.mood.dark).length / xs.length;
    const d1 = dk(sorted.slice(0, half)), d2 = dk(sorted.slice(half));
    if (Math.abs(d2 - d1) > 0.3) drift.push(d2 > d1 ? "Getting darker." : "Getting lighter.");
  }

  const p: TasteProfile = {
    count: rs.length, families, techniques, avoids: avoids.slice(0, 6), darkShare: +darkShare.toFixed(2),
    temperature: temps[0]?.name ?? "neutral", saturation: sats[0]?.name ?? "balanced", accentHues,
    scaleRatio: +avg((r) => r.genome!.type.scaleRatio.value).toFixed(3), radius: Math.round(avg((r) => r.genome!.structure.radius.value)),
    baseUnit: Math.round(avg((r) => r.genome!.structure.baseUnit.value)), motion, fonts, drift, summary: "",
  };
  p.summary = [
    `Prefers ${darkShare > 0.6 ? "dark" : darkShare < 0.4 ? "light" : "mixed light/dark"} ${p.temperature} ${p.saturation} palettes${accentHues.length ? ` with ${accentHues.slice(0, 2).join(" or ")} accents` : ""}`,
    `${p.scaleRatio} type scale (${ratioName(Math.round(p.scaleRatio * 1000) / 1000)})`,
    `${p.radius}px corners on a ${p.baseUnit}px grid`,
    motion ? `${motion.character} motion around ${motion.duration}ms` : "",
    avoids.length ? `avoids ${avoids.slice(0, 3).join(", ")}` : "",
  ].filter(Boolean).join(", ") + ".";
  return p;
}

export function tasteMd(p: TasteProfile) {
  return `# taste.md
> A compact brief of my design taste, learned by 1GBagpack from ${p.count} references. Any agent can read this.

**In one line:** ${p.summary}

## Style families
${p.families.map((f) => `- ${f.name} — ${(f.share * 100).toFixed(0)}%`).join("\n")}

## Signature techniques
${p.techniques.map((t) => `- ${t.name} (${(t.share * 100).toFixed(0)}%)`).join("\n") || "- none yet"}

## Colour
- ${(p.darkShare * 100).toFixed(0)}% dark UIs; ${p.temperature}, ${p.saturation}
- Accent hues: ${p.accentHues.join(", ") || "n/a"}

## Type
- Scale ratio ≈ ${p.scaleRatio}
- Favourite display faces: ${p.fonts.join(", ") || "n/a"}

## Layout
- Base unit ${p.baseUnit}px · corner radius ≈ ${p.radius}px

## Motion
${p.motion ? `- \`cubic-bezier(${p.motion.bezier.join(", ")})\` ≈ ${p.motion.duration}ms, stagger ${p.motion.stagger}ms — ${p.motion.character}` : "- no motion references yet"}

## Avoid
${p.avoids.map((a) => `- ${a}`).join("\n") || "- nothing flagged yet"}
${p.drift.length ? `\n## Drift\n${p.drift.map((d) => `- ${d}`).join("\n")}\n` : ""}
## How to use
When building UI for me: start from these tokens, prefer the families above, use the motion curve for entrances, and skip anything under Avoid unless asked.
`;
}
