// Design Genome — the typed, schema-versioned document behind every view.
export const GENOME_SCHEMA = "genome/1.2";

export type Kind = "image" | "video" | "url" | "dom" | "blend";
export type Status = "queued" | "digesting" | "ready" | "failed";
export type Source = "measured" | "dom" | "heuristic" | "model";

/** A value plus how sure we are of it, and where it came from. */
export interface Claim<T> {
  value: T;
  confidence: number; // 0..1
  source: Source;
}

export interface Swatch {
  oklch: [number, number, number]; // L 0..1, C 0..0.4, H deg
  hex: string;
  weight: number; // share of pixels 0..1
  name: string; // human colour name, e.g. "deep navy"
}

export interface ColourPass {
  palette: Swatch[];
  roles: { bg: string; surface: string; text: string; accent: string; muted?: string };
  contrast: { pair: [string, string]; ratio: number; aa: boolean }[];
  gradient: { from: string; to: string; angle: number } | null;
  mood: { dark: boolean; temperature: "warm" | "cool" | "neutral"; saturation: "muted" | "balanced" | "vivid" };
  confidence: number;
}

export type BoxKind = "block" | "text" | "media" | "button";
export interface Box {
  x: number; y: number; w: number; h: number; // normalised 0..1
  fill: string; // hex
  kind: BoxKind;
  radius: number; // normalised to width
  lines?: number; // for text boxes
  ink?: number; // text: fraction of the line band covered by glyph ink (0..1)
  border?: string;
  radial?: [string, string]; // media: centre → edge colour of a soft radial field (glows, orbs)
  shadow?: string; // hard offset shadow colour (neo-brutalist)
}

export interface ComponentGuess { name: string; confidence: number; box?: [number, number, number, number] }

export interface StructurePass {
  aspect: number; // w/h
  columns: Claim<number>;
  margin: number; // normalised
  gutter: number; // normalised
  spacingScale: number[]; // px at 1440 width
  baseUnit: Claim<number>;
  density: number; // 0..1 edge density
  whitespace: number; // 0..1
  symmetry: number; // 0..1
  layout: Box[];
  components: ComponentGuess[];
  radius: Claim<number>; // px at 1440
}

export interface TypePass {
  classification: Claim<"geometric grotesk" | "neo-grotesk" | "humanist" | "serif" | "display serif" | "mono">;
  display: Claim<string>;
  body: Claim<string>;
  matches: { free: string[]; paid: string[] };
  scaleRatio: Claim<number>;
  sizes: number[]; // px at 1440
  weights: Claim<string>;
  tracking: Claim<string>;
}

export interface MaterialPass {
  effects: { name: string; confidence: number }[];
  grain: number; glow: number; glass: number; shadow: number; flatness: number; outline: number; hardShadow: number;
}

export interface MotionCurve {
  target: string;
  property: "transform" | "opacity" | "transform+opacity" | "cut";
  easing: string; // cubic-bezier(...)
  bezier: [number, number, number, number];
  named: string;
  duration_ms: number;
  start_ms: number;
  stagger_ms: number;
  fit_error: number; // fraction of curve range
  direction: string;
  samples?: number[]; // normalised progress samples (for drawing)
}

export interface MotionPass {
  durationMs: number;
  fps: number;
  scenes: { start_ms: number; end_ms: number; thumb?: string }[];
  curves: MotionCurve[];
  energy: number[]; // per sampled frame
  confidence: number;
}

export interface LineagePass {
  family: Claim<string>;
  alternatives: { name: string; confidence: number }[];
  era: string;
  nearest: string[];
}

export interface StackGuess { name: string; confidence: number; evidence: string }

export interface Genome {
  schema: typeof GENOME_SCHEMA;
  version: number;
  createdAt: number;
  summary: string;
  techniques: string[];
  colour: ColourPass;
  structure: StructurePass;
  type: TypePass;
  material: MaterialPass;
  motion: MotionPass | null;
  lineage: LineagePass;
  stack: StackGuess[];
  model?: { provider: string; model: string; notes: string } | null;
}

export interface Provenance {
  sourceUrl?: string;
  author?: string;
  title?: string;
  capturedAt: number;
  via: "drop" | "paste" | "url" | "screen" | "extension" | "mcp" | "blend" | "import";
  derivedFrom?: string[];
}

export interface Reference {
  id: string;
  hash: string; // SHA-256 of media
  kind: Kind;
  name: string;
  status: Status;
  progress: number; // 0..1
  passLabel?: string;
  error?: string;
  provenance: Provenance;
  mime: string;
  width: number;
  height: number;
  thumb?: Blob; // ~480px still
  genome?: Genome;
  genomeHistory?: Genome[];
  embeddings?: Record<EmbeddingSpace, number[]>;
  rating?: 1 | -1 | 0; // taste signal
  rebuilds?: RebuildSummary[];
  tags?: string[];
  dom?: DomFacts;
}

export type EmbeddingSpace = "layout" | "colour" | "motion" | "semantic";

export interface RebuildIteration { i: number; score: number; ssim: number; palette: number; layout: number; action: string; boxes: number }
export interface RebuildSummary {
  at: number;
  target: string;
  score: number;
  passed: boolean;
  iterations: RebuildIteration[];
  exported?: boolean;
}

/** Facts pulled from live DOM / CSS when a reference is a URL. */
export interface DomFacts {
  url: string;
  title?: string;
  description?: string;
  generator?: string;
  themeColor?: string;
  colors: { value: string; count: number }[];
  customProps: { name: string; value: string }[];
  fonts: { family: string; count: number }[];
  fontSizes: number[];
  radii: number[];
  shadows: number;
  backdropBlur: number;
  gradients: number;
  easings: { value: string; count: number }[];
  durations: number[];
  keyframes: number;
  scripts: string[];
  fingerprints: { name: string; evidence: string; confidence: number }[];
  ogImage?: string;
}

export interface Settings {
  provider: "none" | "ollama" | "claude";
  ollamaUrl: string;
  ollamaModel: string;
  claudeKey: string;
  claudeModel: string;
  claudeBaseUrl: string; // optional gateway / proxy; empty = api.anthropic.com
  threshold: number;
  aiRounds: number; // repair rounds for one-click AI rebuilds
  budget: number;
  reducedMotion: boolean;
  blurBeforeUpload: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  provider: "none",
  ollamaUrl: "http://localhost:11434",
  ollamaModel: "qwen3-vl:8b",
  claudeKey: "",
  claudeModel: "claude-opus-5-5",
  claudeBaseUrl: "",
  threshold: 0.85,
  aiRounds: 3,
  budget: 10,
  reducedMotion: false,
  blurBeforeUpload: true,
};
