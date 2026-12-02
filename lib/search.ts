import { colourName } from "./color";
import type { Reference } from "./types";

// Query understanding without a model: synonyms map plain words onto genome vocabulary,
// colour words match palette names, and everything else matches genome text.
const SYNONYMS: Record<string, string[]> = {
  glassy: ["glassmorphism", "apple-glass"], glass: ["glassmorphism", "apple-glass"], frosted: ["glassmorphism"],
  dark: ["dark mode"], light: ["light"], neon: ["glow", "vivid"], glowing: ["glow"], glow: ["glow"],
  springy: ["spring motion"], spring: ["spring motion"], bouncy: ["spring motion"], stagger: ["staggered reveal"], staggered: ["staggered reveal"],
  grainy: ["grain overlay", "grainy gradient"], noisy: ["grain overlay"], gradient: ["gradient background", "grainy gradient"],
  brutal: ["neo-brutalist"], brutalist: ["neo-brutalist"], swiss: ["swiss / international"], editorial: ["editorial"], serif: ["serif", "editorial"],
  bento: ["bento grid"], cards: ["card grid", "cards"], minimal: ["minimal mono", "generous whitespace"], retro: ["y2k / chrome", "terminal / hacker"],
  hero: ["hero headline", "big type hero"], cta: ["cta button"], nav: ["nav"], mono: ["mono", "terminal / hacker"], terminal: ["terminal / hacker"],
  smooth: ["expo ease-out"], fade: ["fade"], slide: ["slide up"], cut: ["hard cuts"], shadow: ["soft shadows", "hard offset shadow"],
  saas: ["dark saas glow"], apple: ["apple-glass"], y2k: ["y2k / chrome"], outlined: ["thick outlines"], rounded: ["large radius"],
  gsap: ["gsap"], framer: ["framer motion"], three: ["three.js / webgl", "webgl shader"], webgl: ["webgl shader", "three.js / webgl"], lottie: ["lottie"], tailwind: ["tailwind css"],
  warm: ["warm"], cool: ["cool"], vivid: ["vivid"], muted: ["muted"], magnetic: ["magnetic cursor"],
};
const STOP = new Set(["with", "and", "the", "a", "an", "of", "in", "on", "for", "like", "that", "ui", "design", "style", "page", "site"]);

export function haystack(r: Reference) {
  const g = r.genome;
  if (!g) return r.name.toLowerCase();
  return [
    r.name, r.provenance.sourceUrl, r.provenance.title, ...(r.tags ?? []),
    g.summary, g.lineage.family.value, g.lineage.era, ...g.lineage.alternatives.map((a) => a.name), ...g.techniques,
    ...g.structure.components.map((c) => c.name), g.type.classification.value, g.type.display.value, g.type.body.value,
    ...g.material.effects.map((e) => e.name), ...g.stack.map((s) => s.name),
    g.colour.mood.dark ? "dark" : "light", g.colour.mood.temperature, g.colour.mood.saturation,
    ...g.colour.palette.map((s) => s.name), ...Object.values(g.colour.roles).filter(Boolean).map((h) => colourName(h!)),
    ...(g.motion?.curves.map((c) => `${c.named} ${c.property} ${c.direction}`) ?? []),
    r.kind,
  ].filter(Boolean).join(" ").toLowerCase();
}

export function search(refs: Reference[], q: string): { ref: Reference; score: number; why: string[] }[] {
  const terms = q.toLowerCase().split(/[^a-z0-9#.+/-]+/).filter((t) => t && !STOP.has(t));
  if (!terms.length) return refs.map((ref) => ({ ref, score: 0, why: [] }));
  return refs
    .map((ref) => {
      const hay = haystack(ref);
      let score = 0;
      const why: string[] = [];
      for (const t of terms) {
        const alts = [t, ...(SYNONYMS[t] ?? [])];
        const hit = alts.find((a) => hay.includes(a));
        if (hit) {
          // weight by the confidence of the thing that matched, when we know it
          const g = ref.genome;
          let w = 1;
          if (g && g.lineage.family.value.toLowerCase().includes(hit)) w = 0.6 + g.lineage.family.confidence;
          score += w;
          why.push(hit);
        }
      }
      return { ref, score: score / terms.length, why };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
}
