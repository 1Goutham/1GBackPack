import type { ColourPass, DomFacts, LineagePass, MaterialPass, MotionPass, StackGuess, StructurePass, TypePass } from "../types";

interface F { c: ColourPass; s: StructurePass; t: TypePass; m: MaterialPass; mo: MotionPass | null; dom?: DomFacts }

// Style families: a scoring rule over measured features, plus era and canonical references.
const FAMILIES: { name: string; era: string; nearest: string[]; score: (f: F) => number }[] = [
  { name: "Apple-glass", era: "2020s", nearest: ["apple.com product pages", "visionOS UI", "Linear changelog"],
    score: ({ c, m, s }) => 1.6 * m.glass + 0.6 * (s.radius.value > 16 ? 1 : 0) + 0.5 * (c.mood.saturation !== "vivid" ? 1 : 0) + 0.4 * m.glow },
  { name: "Swiss / International", era: "1950s–60s revival", nearest: ["Müller-Brockmann posters", "Vignelli NYC subway"],
    score: ({ c, s, t, m }) => 0.6 * (s.columns.value >= 3 ? 1 : 0) + 0.6 * (c.palette.length <= 5 ? 1 : 0) + 0.4 * (t.classification.value === "neo-grotesk" ? 1 : 0) + 0.5 * m.flatness + 0.4 * (s.radius.value < 4 ? 1 : 0)
      + 0.9 * (!c.mood.dark && oneAccent(c) ? 1 : 0) + 0.4 * (s.components.some((x) => x.name === "hero headline") ? 1 : 0) - 0.6 * m.outline - 0.8 * m.hardShadow },
  { name: "Neo-brutalist", era: "2020s", nearest: ["Gumroad 2021", "Figma Config 2022"],
    score: ({ c, s, m }) => 0.8 * (c.mood.saturation === "vivid" ? 1 : 0) + 0.4 * m.flatness + 0.4 * (s.radius.value < 6 ? 1 : 0) + 0.4 * (c.contrast[0]?.ratio > 12 ? 1 : 0)
      + 1.4 * m.hardShadow + 1.0 * m.outline + 0.5 * (vividCount(c) >= 3 ? 1 : 0) - 0.8 * m.glass - 0.5 * m.glow },
  { name: "Y2K / chrome", era: "1998–2004 revival", nearest: ["early Winamp skins", "MTV2 idents"],
    score: ({ c, m }) => 1.0 * (c.gradient ? 1 : 0) + 0.8 * m.glow + 0.8 * (c.mood.saturation === "vivid" ? 1 : 0) + 0.3 * m.grain },
  { name: "Bento grid", era: "2023–", nearest: ["Apple keynote feature grids", "Raycast landing"],
    score: ({ s }) => 1.4 * (s.components.some((x) => x.name.includes("bento") || x.name.includes("card grid")) ? 1 : 0) + 0.6 * (s.radius.value > 12 ? 1 : 0) + 0.3 * (s.columns.value >= 2 ? 1 : 0) },
  { name: "Dark SaaS glow", era: "2021–", nearest: ["Vercel", "Linear", "Stripe Sessions"],
    score: ({ c, m }) => 1.0 * (c.mood.dark ? 1 : 0) + 1.6 * m.glow + 0.5 * (c.gradient ? 1 : 0) + 0.4 * (c.mood.temperature === "cool" ? 1 : 0) + 0.4 * (c.mood.dark && Math.max(...c.palette.map((p) => p.oklch[1])) > 0.12 ? 1 : 0) },
  { name: "Editorial", era: "timeless", nearest: ["NYT Magazine features", "Kinfolk"],
    score: ({ t, s }) => 1.4 * (["serif", "display serif"].includes(t.classification.value) ? 1 : 0) + 0.6 * s.whitespace + 0.3 * (t.scaleRatio.value >= 1.333 ? 1 : 0) },
  { name: "Minimal mono", era: "2010s–", nearest: ["Dieter Rams-inspired portfolios", "iA Writer"],
    score: ({ c, s, m }) => 1.0 * (c.mood.saturation === "muted" && !oneAccent(c) ? 1 : 0) + 0.7 * s.whitespace + 0.3 * m.flatness - 0.6 * m.glow - 0.6 * m.hardShadow },
  { name: "Terminal / hacker", era: "1980s revival", nearest: ["Warp", "cool-retro-term"],
    score: ({ t, c }) => 1.6 * (t.classification.value === "mono" ? 1 : 0) + 0.6 * (c.mood.dark ? 1 : 0) },
  { name: "Grainy gradient", era: "2021–", nearest: ["Stripe gradient mesh", "Spotify Wrapped"],
    score: ({ c, m }) => 1.2 * m.grain + 1.0 * (c.gradient ? 1 : 0) + 0.3 * (c.mood.saturation !== "muted" ? 1 : 0) },
];

const vividCount = (c: ColourPass) => c.palette.filter((p) => p.oklch[1] > 0.12 && p.weight > 0.01).length;
/** Mostly neutral palette with exactly one strong accent (Swiss red, Klein blue…). */
const oneAccent = (c: ColourPass) => vividCount(c) === 1 && c.palette.filter((p) => p.oklch[1] < 0.04).reduce((s, p) => s + p.weight, 0) > 0.6;

export function lineagePass(f: F): LineagePass {
  const scored = FAMILIES.map((fam) => ({ fam, s: fam.score(f) }));
  // softmax with temperature so the top score isn't overconfident
  const T = 0.55;
  const mx = Math.max(...scored.map((x) => x.s));
  const exps = scored.map((x) => Math.exp((x.s - mx) / T));
  const Z = exps.reduce((a, b) => a + b, 0);
  const ranked = scored.map((x, i) => ({ name: x.fam.name, confidence: exps[i] / Z, fam: x.fam })).sort((a, b) => b.confidence - a.confidence);
  const top = ranked[0];
  return {
    family: { value: top.name, confidence: +Math.min(0.9, top.confidence * 1.6).toFixed(2), source: "heuristic" },
    alternatives: ranked.slice(1, 4).map((r) => ({ name: r.name, confidence: +r.confidence.toFixed(2) })),
    era: top.fam.era,
    nearest: top.fam.nearest,
  };
}

/** Top-3 implementation guesses with calibrated-ish confidence. DOM fingerprints dominate when present. */
export function stackPass(f: F): StackGuess[] {
  const g = new Map<string, { c: number; e: string[] }>();
  const add = (name: string, c: number, e: string) => {
    const cur = g.get(name) ?? { c: 0, e: [] };
    cur.c = 1 - (1 - cur.c) * (1 - c); // noisy-OR combine evidence
    cur.e.push(e);
    g.set(name, cur);
  };
  const { c, m, mo, s, dom } = f;
  add("CSS only", 0.25, "baseline prior");
  if (m.glass > 0.4) add("CSS backdrop-filter", 0.55, "translucent blurred panels");
  if (m.grain > 0.4) add("WebGL shader", 0.3, "animated/static grain texture");
  if (m.glow > 0.4 && c.mood.dark) add("Tailwind CSS", 0.3, "dark glow SaaS pattern");
  if (s.radius.value > 10) add("Tailwind CSS", 0.15, "rounded utility-style cards");
  if (mo) {
    const fitted = mo.curves.filter((x) => x.property !== "cut");
    const spring = fitted.filter((x) => x.named.includes("back") || x.bezier[1] > 1.05).length;
    const expo = fitted.filter((x) => /expo|quint/.test(x.named)).length;
    const stag = fitted.filter((x) => x.stagger_ms > 0).length;
    if (spring) add("Framer Motion", Math.min(0.7, 0.35 + spring * 0.1), "spring overshoot on transforms");
    if (stag) add("GSAP", Math.min(0.6, 0.3 + stag * 0.06), "staggered timelines");
    if (expo) add("Framer Motion", 0.25, "expo/quint ease-outs");
    if (fitted.length > 6) add("GSAP", 0.3, "many sequenced tweens (ScrollTrigger-like)");
    if (mo.curves.some((x) => x.property === "cut")) add("Video / Lottie", 0.25, "hard cuts suggest edited footage");
    if (fitted.length && fitted.every((x) => x.property === "opacity")) add("CSS transitions", 0.35, "opacity-only fades");
  }
  if (dom) for (const fp of dom.fingerprints) add(fp.name, fp.confidence, fp.evidence);
  return [...g.entries()]
    .map(([name, v]) => ({ name, confidence: +v.c.toFixed(2), evidence: v.e.join("; ") }))
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);
}

export function techniquesOf(f: F, lineage: LineagePass, stack: StackGuess[]): string[] {
  const t = new Set<string>();
  const { c, m, s, mo } = f;
  if (m.glass > 0.4) t.add("glassmorphism");
  if (m.grain > 0.4) t.add("grain overlay");
  if (m.glow > 0.4) t.add("glow");
  if (m.shadow > 0.45) t.add("soft shadows");
  if (m.hardShadow > 0.4) t.add("hard offset shadow");
  if (m.outline > 0.4) t.add("thick outlines");
  if (c.gradient) t.add("gradient background");
  if (c.mood.dark) t.add("dark mode");
  for (const comp of s.components) {
    if (comp.name.includes("bento")) t.add("bento grid");
    if (comp.name.includes("card")) t.add("card grid");
    if (comp.name.includes("hero headline")) t.add("big type hero");
  }
  if (s.radius.value >= 20) t.add("large radius");
  if (s.whitespace > 0.7) t.add("generous whitespace");
  if (mo) {
    for (const x of mo.curves) {
      if (x.property === "cut") t.add("hard cuts");
      else if (x.named.includes("back") || x.bezier[1] > 1.05) t.add("spring motion");
      else if (/expo|quint/.test(x.named)) t.add("expo ease-out");
      if (x.stagger_ms > 0) t.add("staggered reveal");
      if (x.property === "opacity") t.add("fade");
      if (x.direction.includes("up") && x.property !== "cut") t.add("slide up");
    }
  }
  if (stack[0] && stack[0].confidence > 0.5 && stack[0].name !== "CSS only") t.add(stack[0].name);
  t.add(lineage.family.value);
  return [...t];
}
