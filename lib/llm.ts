"use client";
// Optional judgement pass. Measurements come from code; the model only judges what needs taste:
// style lineage, component naming, stack, font identity. Local Ollama by default, the user's own
// Claude key as an upgrade. Nothing is sent anywhere unless the user picks a provider.
import Anthropic from "@anthropic-ai/sdk";
import { blobToBase64, privacyBlur } from "./media";
import type { Genome, Settings } from "./types";

export interface Judgement {
  lineage: { family: string; confidence: number; era: string; nearest: string[] };
  components: { name: string; confidence: number }[];
  stack: { name: string; confidence: number; evidence: string }[];
  font: { display: string; body: string; confidence: number };
  techniques: string[];
  summary: string;
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["lineage", "components", "stack", "font", "techniques", "summary"],
  properties: {
    lineage: { type: "object", additionalProperties: false, required: ["family", "confidence", "era", "nearest"], properties: { family: { type: "string" }, confidence: { type: "number" }, era: { type: "string" }, nearest: { type: "array", items: { type: "string" } } } },
    components: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "confidence"], properties: { name: { type: "string" }, confidence: { type: "number" } } } },
    stack: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "confidence", "evidence"], properties: { name: { type: "string" }, confidence: { type: "number" }, evidence: { type: "string" } } } },
    font: { type: "object", additionalProperties: false, required: ["display", "body", "confidence"], properties: { display: { type: "string" }, body: { type: "string" }, confidence: { type: "number" } } },
    techniques: { type: "array", items: { type: "string" } },
    summary: { type: "string" },
  },
} as const;

function prompt(g: Genome) {
  const facts = {
    measured_palette: g.colour.palette.slice(0, 8).map((s) => `${s.hex} ${s.name} ${(s.weight * 100).toFixed(0)}%`),
    roles: g.colour.roles, mood: g.colour.mood,
    layout: { columns: g.structure.columns.value, components: g.structure.components, radius_px: g.structure.radius.value, whitespace: g.structure.whitespace },
    type: { class: g.type.classification.value, scale: g.type.scaleRatio.value, sizes: g.type.sizes },
    material: g.material.effects,
    motion: g.motion?.curves.slice(0, 6).map((c) => `${c.property} ${c.direction} ${c.easing} ${c.duration_ms}ms stagger ${c.stagger_ms}`) ?? "static",
    heuristic_lineage: g.lineage, heuristic_stack: g.stack,
  };
  return `You are the judgement pass of a design-analysis engine. Measurements below came from deterministic code and are reliable — do not contradict numbers. Judge only what needs taste, from the image plus these facts.

Return JSON with:
- lineage: the style family (e.g. Apple-glass, Swiss / International, Neo-brutalist, Y2K / chrome, Bento grid, Dark SaaS glow, Editorial, Minimal mono, Terminal / hacker, Grainy gradient, or a better-fitting name), a calibrated confidence 0..1 (0.8 should mean right ~80% of the time), era, and 2-3 nearest well-known references.
- components: the UI components you can see, each with confidence.
- stack: top 3 likely implementations (CSS only, Tailwind, Framer Motion, GSAP, WebGL shader, Three.js, Lottie, Rive, Spline, Webflow, Framer...) with confidence and the visual evidence.
- font: closest display and body font families (prefer Google Fonts names) with one confidence.
- techniques: short technique names a designer would search for (e.g. "magnetic cursor", "displacement transition", "glassmorphism").
- summary: one sentence a designer would use to describe it.

Measured facts:
${JSON.stringify(facts)}`;
}

export async function judge(thumb: Blob, g: Genome, s: Settings): Promise<{ j: Judgement; model: string } | null> {
  if (s.provider === "none") return null;
  const img = s.provider === "claude" && s.blurBeforeUpload ? await privacyBlur(thumb) : thumb;
  const b64 = await blobToBase64(img);
  const mediaType = img.type === "image/jpeg" ? "image/jpeg" : img.type === "image/png" ? "image/png" : "image/webp";

  if (s.provider === "ollama") {
    const res = await fetch(`${s.ollamaUrl.replace(/\/$/, "")}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: s.ollamaModel,
        stream: false,
        format: SCHEMA,
        options: { temperature: 0.2 },
        messages: [{ role: "user", content: prompt(g), images: [b64] }],
      }),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}: ${await res.text().catch(() => "")}`.slice(0, 200));
    const data = await res.json();
    return { j: JSON.parse(data.message.content), model: s.ollamaModel };
  }

  // Claude, with the user's own key, called straight from their machine (key never touches a server).
  const client = new Anthropic({ apiKey: s.claudeKey, dangerouslyAllowBrowser: true, baseURL: s.claudeBaseUrl || undefined });
  const msg = await client.beta.messages.create({
    model: s.claudeModel || "claude-opus-5-5",
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA as unknown as Record<string, unknown> } },
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: mediaType, data: b64 } },
      { type: "text", text: prompt(g) },
    ] }],
  });
  if (msg.stop_reason === "refusal") throw new Error("The model declined this reference.");
  const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  return { j: JSON.parse(text), model: msg.model };
}

/** Merge model judgement into the measured genome: model fields are tagged source "model". */
export function mergeJudgement(g: Genome, j: Judgement, provider: string, model: string): Genome {
  const out: Genome = structuredClone(g);
  const c = Math.max(0, Math.min(1, j.lineage.confidence));
  if (c >= g.lineage.family.confidence * 0.9 || j.lineage.family === g.lineage.family.value) {
    const prev = g.lineage.family;
    out.lineage = {
      family: { value: j.lineage.family, confidence: +(j.lineage.family === prev.value ? Math.min(0.95, 1 - (1 - c) * (1 - prev.confidence)) : c).toFixed(2), source: "model" },
      alternatives: [{ name: prev.value, confidence: prev.confidence }, ...g.lineage.alternatives].filter((a) => a.name !== j.lineage.family).slice(0, 3),
      era: j.lineage.era || g.lineage.era,
      nearest: j.lineage.nearest?.length ? j.lineage.nearest : g.lineage.nearest,
    };
  }
  for (const comp of j.components ?? []) {
    const hit = out.structure.components.find((x) => x.name.toLowerCase() === comp.name.toLowerCase());
    if (hit) hit.confidence = +Math.min(0.97, 1 - (1 - hit.confidence) * (1 - comp.confidence)).toFixed(2);
    else out.structure.components.push({ name: comp.name, confidence: +Math.min(0.8, comp.confidence).toFixed(2) });
  }
  const stack = new Map(out.stack.map((s) => [s.name.toLowerCase(), s]));
  for (const s of j.stack ?? []) {
    const k = s.name.toLowerCase();
    const cur = stack.get(k);
    if (cur) { cur.confidence = +Math.min(0.97, 1 - (1 - cur.confidence) * (1 - s.confidence * 0.8)).toFixed(2); cur.evidence += `; model: ${s.evidence}`; }
    else stack.set(k, { name: s.name, confidence: +(s.confidence * 0.8).toFixed(2), evidence: `model: ${s.evidence}` });
  }
  out.stack = [...stack.values()].sort((a, b) => b.confidence - a.confidence).slice(0, 5);
  if (j.font?.display && out.type.display.source !== "dom") {
    out.type.display = { value: j.font.display, confidence: +Math.min(0.85, j.font.confidence).toFixed(2), source: "model" };
    out.type.body = { value: j.font.body || j.font.display, confidence: +Math.min(0.8, j.font.confidence).toFixed(2), source: "model" };
  }
  out.techniques = [...new Set([...out.techniques, ...(j.techniques ?? []).map((t) => t.toLowerCase())])].slice(0, 24);
  out.summary = j.summary ? `${j.summary} ${g.summary}` : g.summary;
  out.model = { provider, model, notes: j.summary };
  out.version = g.version + 1;
  return out;
}

export async function testProvider(s: Settings): Promise<string> {
  if (s.provider === "ollama") {
    const r = await fetch(`${s.ollamaUrl.replace(/\/$/, "")}/api/tags`);
    if (!r.ok) throw new Error(`Ollama answered ${r.status}`);
    const tags = (await r.json()).models?.map((m: { name: string }) => m.name) ?? [];
    return tags.includes(s.ollamaModel) ? `Connected. ${s.ollamaModel} is installed.` : `Connected, but ${s.ollamaModel} is not pulled. Run: ollama pull ${s.ollamaModel}. Installed: ${tags.join(", ") || "none"}`;
  }
  if (s.provider === "claude") {
    const client = new Anthropic({ apiKey: s.claudeKey, dangerouslyAllowBrowser: true, baseURL: s.claudeBaseUrl || undefined });
    const m = await client.models.retrieve(s.claudeModel || "claude-opus-5-5");
    return `Key works. ${m.display_name} is available.`;
  }
  return "Local measurement only. No model calls.";
}
