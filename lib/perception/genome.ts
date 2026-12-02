import { parseCssColor, hexToOklch, colourName, contrastRatio } from "../color";
import { GENOME_SCHEMA, type DomFacts, type Genome } from "../types";
import { colourPass } from "./colour";
import { lineagePass, stackPass, techniquesOf } from "./lineage";
import { materialPass } from "./material";
import { motionPass, type Frame } from "./motion";
import { downscale, type Raster } from "./raster";
import { structurePass } from "./structure";
import { typePass } from "./typography";

export type PassName = "colour" | "structure" | "type" | "material" | "motion" | "lineage" | "stack";
export type Progress = (pass: PassName | "model" | "embed", fraction: number) => void | Promise<void>;

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Build a Design Genome from a still (and optional frames). Pure measurement, no model. */
export async function buildGenome(still: Raster, opts: { frames?: Frame[]; durationMs?: number; dom?: DomFacts; onProgress?: Progress } = {}): Promise<Genome> {
  const p = opts.onProgress ?? (() => {});
  const small = downscale(still, 360);
  const mid = downscale(still, 320);
  const big = downscale(still, 960);

  await p("colour", 0.05); await tick();
  const colour = colourPass(mid);
  if (opts.dom) mergeDomColours(colour, opts.dom);

  await p("structure", 0.2); await tick();
  const structure = structurePass(small);
  if (opts.dom?.radii.length) {
    const r = opts.dom.radii.filter((v) => v > 0);
    if (r.length) structure.radius = { value: r[r.length >> 1], confidence: 0.85, source: "dom" };
  }

  await p("type", 0.4); await tick();
  const type = typePass(big, structure.layout, colour.roles.bg, opts.dom);

  await p("material", 0.55); await tick();
  const material = materialPass(downscale(still, 480), structure.layout, colour.roles.bg, opts.dom);

  let motion = null;
  if (opts.frames && opts.frames.length > 2) {
    await p("motion", 0.65); await tick();
    motion = motionPass(opts.frames, opts.durationMs ?? 0);
  }
  if (opts.dom && opts.dom.easings.length) {
    // Real easing curves straight from CSS.
    motion = motion ?? { durationMs: 0, fps: 0, scenes: [], curves: [], energy: [], confidence: 0.9 };
    for (const e of opts.dom.easings.slice(0, 6)) {
      const nums = e.value.match(/[-\d.]+/g)?.map(Number) ?? [0.25, 0.1, 0.25, 1];
      motion.curves.push({
        target: `css (${e.count}×)`, property: "transform+opacity", easing: e.value, bezier: nums.slice(0, 4) as [number, number, number, number],
        named: "from stylesheet", duration_ms: opts.dom.durations[Math.floor(opts.dom.durations.length / 2)] ?? 300, start_ms: 0, stagger_ms: 0, fit_error: 0, direction: "",
      });
    }
  }

  await p("lineage", 0.8); await tick();
  const f = { c: colour, s: structure, t: type, m: material, mo: motion, dom: opts.dom };
  const lineage = lineagePass(f);
  await p("stack", 0.88);
  const stack = stackPass(f);
  const techniques = techniquesOf(f, lineage, stack);

  const g: Genome = {
    schema: GENOME_SCHEMA,
    version: 1,
    createdAt: Date.now(),
    summary: "",
    techniques,
    colour, structure, type, material, motion, lineage, stack,
    model: null,
  };
  g.summary = summarise(g);
  return g;
}

function mergeDomColours(c: ReturnType<typeof colourPass>, dom: DomFacts) {
  const vars = dom.customProps.map((p) => ({ name: p.name, hex: parseCssColor(p.value) })).filter((v) => v.hex);
  const role = (re: RegExp) => vars.find((v) => re.test(v.name))?.hex ?? undefined;
  const bg = role(/(^|-)(bg|background|canvas|base)(-|$)/i);
  const accent = role(/(accent|primary|brand)/i);
  const text = role(/(^|-)(fg|foreground|text|ink)(-|$)/i);
  if (bg) c.roles.bg = bg;
  if (accent) c.roles.accent = accent;
  if (text) c.roles.text = text;
  // add CSS colours to the palette with a small weight so tokens are complete
  for (const col of dom.colors.slice(0, 6)) {
    if (!c.palette.some((s) => s.hex === col.value))
      c.palette.push({ hex: col.value, oklch: hexToOklch(col.value), weight: 0.01, name: colourName(col.value) });
  }
  if (bg || accent || text) {
    c.confidence = Math.max(c.confidence, 0.9);
    c.contrast = ([[c.roles.text, c.roles.bg], [c.roles.accent, c.roles.bg]] as [string, string][]).map((pair) => {
      const ratio = contrastRatio(pair[0], pair[1]);
      return { pair, ratio: +ratio.toFixed(2), aa: ratio >= 4.5 };
    });
  }
}

export function summarise(g: Genome) {
  const mood = `${g.colour.mood.dark ? "dark" : "light"} ${g.colour.mood.temperature} ${g.colour.mood.saturation}`;
  const comps = g.structure.components.slice(0, 3).map((c) => c.name).join(", ");
  const mo = g.motion?.curves.filter((c) => c.property !== "cut")[0];
  return [
    `${g.lineage.family.value} (${g.lineage.family.confidence}) · ${mood} palette, accent ${colourName(g.colour.roles.accent)}.`,
    comps ? `Layout: ${comps}; ${g.structure.columns.value}-column rhythm on a ${g.structure.baseUnit.value}px base.` : "",
    `Type: ${g.type.classification.value}, ${g.type.scaleRatio.value} scale.`,
    mo ? `Motion: ${mo.named} over ${mo.duration_ms}ms.` : "",
    g.stack[0] ? `Likely built with ${g.stack[0].name} (${g.stack[0].confidence}).` : "",
  ].filter(Boolean).join(" ");
}
