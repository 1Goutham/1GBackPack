"use client";
import { motion } from "framer-motion";
import { ExternalLink, RefreshCw, ThumbsDown, ThumbsUp, Trash2, Wand2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { mediaUrlFor, patchRef, redigest, removeRef, useBag } from "@/lib/bag";
import { fmtOklch, hexToOklch as hexToLch } from "@/lib/color";
import { similar } from "@/lib/embed";
import { bezierY } from "@/lib/perception/motion";
import { ratioName } from "@/lib/perception/typography";
import type { EmbeddingSpace, Genome, Reference } from "@/lib/types";
import { useObjectUrl } from "./BagView";
import { Button, Code, Conf, cx, Meter, Segmented, spring, Swatch } from "./ui";

type Tab = "overview" | "structure" | "type" | "colour" | "material" | "motion" | "stack" | "json";

export function Inspector({ id, onClose, onRebuild, onOpen }: { id: string; onClose: () => void; onRebuild: (id: string) => void; onOpen: (id: string) => void }) {
  const refs = useBag((s) => s.refs);
  const r = refs.find((x) => x.id === id);
  const [tab, setTab] = useState<Tab>("overview");
  const [overlay, setOverlay] = useState({ boxes: true, grid: false, labels: false });
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const thumbUrl = useObjectUrl(r?.thumb);

  useEffect(() => {
    let u: string | null = null;
    if (r && r.kind === "video") mediaUrlFor(r).then((x) => { u = x; setMediaUrl(x); });
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [r?.id, r?.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!r || !r.genome) return null;
  const g = r.genome;

  return (
    <motion.div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
      <motion.div role="dialog" aria-label={`Genome inspector: ${r.name}`} onMouseDown={(e) => e.stopPropagation()}
        initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={spring}
        className="absolute inset-2 sm:inset-4 lg:inset-6 panel flex flex-col overflow-hidden">
        <header className="flex items-center gap-3 px-4 h-14 border-b border-line-soft shrink-0">
          <div className="min-w-0">
            <div className="text-[15px] font-medium truncate">{r.name}</div>
            <div className="mono text-[11px] text-muted truncate">
              {g.schema} v{g.version} · {r.kind} · {r.width}×{r.height} · thrown {new Date(r.provenance.capturedAt).toLocaleString()} via {r.provenance.via}
              {r.provenance.sourceUrl && <> · <a className="hover:text-accent" href={r.provenance.sourceUrl} target="_blank" rel="noreferrer">source <ExternalLink size={10} className="inline" /></a></>}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Button aria-label="More like this (taste +)" title="Taste signal: more like this" className={r.rating === 1 ? "text-ok" : ""} onClick={() => patchRef(r.id, { rating: r.rating === 1 ? 0 : 1 })}><ThumbsUp size={15} /></Button>
            <Button aria-label="Not my taste" title="Taste signal: reject" className={r.rating === -1 ? "text-err" : ""} onClick={() => patchRef(r.id, { rating: r.rating === -1 ? 0 : -1 })}><ThumbsDown size={15} /></Button>
            <Button title="Re-run the passes (keeps the old genome as a version)" onClick={() => redigest(r.id)}><RefreshCw size={15} /><span className="hidden sm:inline">Re-digest</span></Button>
            <Button variant="danger" aria-label="Delete" onClick={() => { if (confirm(`Remove “${r.name}” from the bag?`)) { removeRef(r.id); onClose(); } }}><Trash2 size={15} /></Button>
            <Button variant="primary" onClick={() => onRebuild(r.id)}><Wand2 size={15} /> Rebuild</Button>
            <Button aria-label="Close" onClick={onClose}><X size={17} /></Button>
          </div>
        </header>
        <div className="flex-1 min-h-0 grid lg:grid-cols-[minmax(0,1.25fr)_minmax(380px,1fr)]">
          {/* media + overlays */}
          <div className="min-h-0 overflow-auto p-4 border-b lg:border-b-0 lg:border-r border-line-soft bg-bg-2">
            <div className="flex flex-wrap gap-1.5 mb-3">
              {(["boxes", "grid", "labels"] as const).map((k) => (
                <button key={k} onClick={() => setOverlay((o) => ({ ...o, [k]: !o[k] }))}
                  className={cx("text-[12px] rounded-md px-2 h-7 border", overlay[k] ? "border-accent/50 text-accent bg-accent/10" : "border-line text-muted")}>
                  {k === "boxes" ? "Layout boxes" : k === "grid" ? "Grid & margins" : "Spacing labels"}
                </button>
              ))}
              <span className="text-[11.5px] text-muted self-center ml-auto">{g.structure.layout.length} boxes measured</span>
            </div>
            <div className="relative mx-auto checker rounded-lg overflow-hidden" style={{ aspectRatio: g.structure.aspect, maxHeight: "72vh", maxWidth: `calc(72vh * ${g.structure.aspect})` }}>
              {r.kind === "video" && mediaUrl ? (
                <video src={mediaUrl} className="absolute inset-0 w-full h-full object-contain" controls loop muted autoPlay playsInline />
              ) : thumbUrl && <img src={thumbUrl} alt={r.name} className="absolute inset-0 w-full h-full object-cover" />}
              <Overlays g={g} show={overlay} />
            </div>
            {g.model && <p className="text-[12px] text-muted mt-3">Judgement pass by <span className="text-ink-2">{g.model.provider} · {g.model.model}</span>. Fields marked <span className="mono">ai</span> came from the model; <span className="mono">m</span> are measured.</p>}
          </div>
          {/* passes */}
          <div className="min-h-0 flex flex-col">
            <div className="px-4 pt-3 pb-2 overflow-x-auto shrink-0">
              <Segmented size="sm" value={tab} onChange={setTab} options={[
                { value: "overview", label: "Overview" }, { value: "structure", label: "Structure" }, { value: "type", label: "Type" }, { value: "colour", label: "Colour" },
                { value: "material", label: "Material" }, { value: "motion", label: "Motion" }, { value: "stack", label: "Stack" }, { value: "json", label: "JSON" },
              ]} />
            </div>
            <div className="flex-1 min-h-0 overflow-auto px-4 pb-6">
              {tab === "overview" && <Overview r={r} g={g} refs={refs} onOpen={onOpen} />}
              {tab === "structure" && <StructureTab g={g} />}
              {tab === "type" && <TypeTab g={g} />}
              {tab === "colour" && <ColourTab g={g} />}
              {tab === "material" && <MaterialTab g={g} />}
              {tab === "motion" && <MotionTab g={g} />}
              {tab === "stack" && <StackTab g={g} r={r} />}
              {tab === "json" && <Code code={JSON.stringify(g, null, 2)} name={`${r.name.replace(/\W+/g, "-")}.genome.json`} lang="json" />}
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

function Overlays({ g, show }: { g: Genome; show: { boxes: boolean; grid: boolean; labels: boolean } }) {
  const s = g.structure;
  const cols = s.columns.value;
  const colW = cols > 0 ? (1 - 2 * s.margin - (cols - 1) * s.gutter) / cols : 0;
  const kindColour = { text: "#86a9ff", block: "#ff8a3d", media: "#7fd7a2", button: "#f3c453" } as const;
  // vertical gaps between stacked boxes, for spacing labels
  const gaps = useMemo(() => {
    const out: { x: number; y: number; h: number; px: number }[] = [];
    const sorted = [...s.layout].filter((b) => b.w > 0.08).sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length && out.length < 14; i++) {
      const a = sorted[i - 1], b = sorted[i];
      const gap = b.y - (a.y + a.h);
      if (gap > 0.01 && Math.abs(a.x - b.x) < 0.05) out.push({ x: b.x, y: a.y + a.h, h: gap, px: Math.round((gap / s.aspect) * 1440 * (1 / 1)) });
    }
    return out;
  }, [s]);
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 1000 1000" preserveAspectRatio="none">
      {show.grid && cols > 0 && Array.from({ length: cols }, (_, i) => (
        <rect key={i} x={(s.margin + i * (colW + s.gutter)) * 1000} y={0} width={colW * 1000} height={1000} fill="#ff7066" opacity={0.09} />
      ))}
      {show.grid && <><line x1={s.margin * 1000} x2={s.margin * 1000} y1={0} y2={1000} stroke="#ff7066" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeDasharray="4 4" /><line x1={(1 - s.margin) * 1000} x2={(1 - s.margin) * 1000} y1={0} y2={1000} stroke="#ff7066" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeDasharray="4 4" /></>}
      {show.boxes && s.layout.map((b, i) => (
        <rect key={i} x={b.x * 1000} y={b.y * 1000} width={b.w * 1000} height={b.h * 1000} rx={b.radius * 1000} fill="none" stroke={kindColour[b.kind]} strokeWidth={1.2} vectorEffect="non-scaling-stroke" opacity={0.9} />
      ))}
      {show.labels && gaps.map((gp, i) => (
        <g key={i}>
          <line x1={gp.x * 1000 + 8} x2={gp.x * 1000 + 8} y1={gp.y * 1000} y2={(gp.y + gp.h) * 1000} stroke="#f3c453" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          <foreignObject x={gp.x * 1000 + 14} y={(gp.y + gp.h / 2) * 1000 - 14} width={120} height={28}><span className="mono text-[10px] bg-warn text-accent-ink rounded px-1">{gp.px}px</span></foreignObject>
        </g>
      ))}
    </svg>
  );
}

const H = ({ children }: { children: React.ReactNode }) => <h3 className="text-[11.5px] uppercase tracking-[0.08em] text-muted mt-5 mb-2">{children}</h3>;
const Row = ({ k, v, c }: { k: string; v: React.ReactNode; c?: { confidence?: number; value?: unknown; source?: Genome["lineage"]["family"]["source"] } }) => (
  <div className="flex items-center gap-3 py-1.5 border-b border-line-soft/60 text-[13px]">
    <span className="text-muted w-32 shrink-0">{k}</span>
    <span className="text-ink min-w-0 flex-1 truncate">{v}</span>
    {c && <Conf value={c.confidence ?? (typeof c.value === "number" ? c.value : 0)} source={c.source} />}
  </div>
);

function Overview({ r, g, refs, onOpen }: { r: Reference; g: Genome; refs: Reference[]; onOpen: (id: string) => void }) {
  const [space, setSpace] = useState<EmbeddingSpace>("semantic");
  const sims = similar(r, refs, space, 6);
  return (
    <div>
      <p className="text-[14px] text-ink-2 leading-relaxed mt-2">{g.summary}</p>
      <H>Style lineage</H>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[17px] font-medium">{g.lineage.family.value}</span>
        <Conf value={g.lineage.family.confidence} source={g.lineage.family.source} />
        <span className="text-[12px] text-muted">· {g.lineage.era}</span>
      </div>
      <div className="mt-2 space-y-1.5">{g.lineage.alternatives.map((a) => <Meter key={a.name} label={a.name} value={a.confidence} tone="warn" />)}</div>
      <div className="text-[12.5px] text-muted mt-2">Nearest: {g.lineage.nearest.join(" · ")}</div>
      <H>Techniques</H>
      <div className="flex flex-wrap gap-1.5">{g.techniques.map((t) => <span key={t} className="text-[12px] raised rounded-md px-2 py-0.5">{t}</span>)}</div>
      <H>Palette</H>
      <div className="flex h-8 rounded-lg overflow-hidden">{g.colour.palette.map((s) => <span key={s.hex} title={`${s.name} ${s.hex}`} style={{ background: s.hex, flex: Math.max(0.05, s.weight) }} />)}</div>
      <H>Find similar — along one dimension</H>
      <Segmented size="sm" value={space} onChange={setSpace} options={[{ value: "semantic", label: "Style" }, { value: "colour", label: "Palette" }, { value: "layout", label: "Layout" }, { value: "motion", label: "Motion" }]} />
      <div className="grid grid-cols-3 gap-2 mt-3">
        {sims.length ? sims.map(({ ref, score }) => <SimCard key={ref.id} r={ref} score={score} onOpen={onOpen} />) : <div className="col-span-3 text-[12.5px] text-muted">Throw more references to compare.</div>}
      </div>
    </div>
  );
}

function SimCard({ r, score, onOpen }: { r: Reference; score: number; onOpen: (id: string) => void }) {
  const url = useObjectUrl(r.thumb);
  return (
    <button onClick={() => onOpen(r.id)} className="text-left raised rounded-lg overflow-hidden hover:border-accent/50">
      <div className="aspect-[16/10] checker">{url && <img src={url} alt="" className="w-full h-full object-cover" />}</div>
      <div className="px-2 py-1 flex items-center justify-between gap-1"><span className="text-[11.5px] truncate">{r.name}</span><span className="mono text-[10.5px] text-muted">{score.toFixed(2)}</span></div>
    </button>
  );
}

function StructureTab({ g }: { g: Genome }) {
  const s = g.structure;
  return (
    <div>
      <H>Grid</H>
      <Row k="Columns" v={s.columns.value} c={s.columns} />
      <Row k="Margin" v={`${(s.margin * 100).toFixed(1)}% · ${Math.round(s.margin * 1440)}px @1440`} />
      <Row k="Gutter" v={`${(s.gutter * 100).toFixed(1)}% · ${Math.round(s.gutter * 1440)}px @1440`} />
      <Row k="Base unit" v={`${s.baseUnit.value}px`} c={s.baseUnit} />
      <Row k="Spacing scale" v={<span className="mono">{s.spacingScale.join(" · ") || "—"}</span>} />
      <Row k="Corner radius" v={`${s.radius.value}px`} c={s.radius} />
      <H>Composition</H>
      <Meter label="Whitespace" value={s.whitespace} />
      <div className="h-1.5" />
      <Meter label="Symmetry" value={s.symmetry} />
      <div className="h-1.5" />
      <Meter label="Edge density" value={Math.min(1, s.density)} />
      <H>Component inventory</H>
      {s.components.length ? s.components.map((c) => <Row key={c.name} k={c.name} v="" c={{ confidence: c.confidence }} />) : <p className="text-[12.5px] text-muted">No named components detected.</p>}
      <H>Boxes by kind</H>
      <div className="flex gap-2 flex-wrap text-[12px]">
        {(["block", "text", "media", "button"] as const).map((k) => <span key={k} className="raised rounded-md px-2 py-0.5">{k} <span className="mono text-muted">{s.layout.filter((b) => b.kind === k).length}</span></span>)}
      </div>
    </div>
  );
}

function TypeTab({ g }: { g: Genome }) {
  const t = g.type;
  const max = Math.max(...t.sizes, 16);
  return (
    <div>
      <H>Classification</H>
      <Row k="Class" v={t.classification.value} c={t.classification} />
      <Row k="Display" v={t.display.value} c={t.display} />
      <Row k="Body" v={t.body.value} c={t.body} />
      <Row k="Weights" v={t.weights.value} c={t.weights} />
      <Row k="Tracking" v={t.tracking.value} c={t.tracking} />
      <H>Closest matches</H>
      <div className="text-[13px]"><span className="text-muted">Free (Google Fonts): </span>{t.matches.free.join(", ")}</div>
      <div className="text-[13px] mt-1"><span className="text-muted">Paid: </span>{t.matches.paid.join(", ")}</div>
      <H>Type scale — {t.scaleRatio.value} ({ratioName(t.scaleRatio.value)})</H>
      <Conf value={t.scaleRatio.confidence} source={t.scaleRatio.source} />
      <div className="mt-3 space-y-1">
        {[...t.sizes].reverse().map((sz) => (
          <div key={sz} className="flex items-baseline gap-3">
            <span className="mono text-[11px] text-muted w-12 shrink-0">{sz}px</span>
            <span className="truncate text-ink" style={{ fontSize: Math.max(11, (sz / max) * 40), fontFamily: `"${t.display.value}", system-ui` }}>Design genome</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ColourTab({ g }: { g: Genome }) {
  const c = g.colour;
  return (
    <div>
      <div className="flex items-center gap-2 mt-2"><span className="text-[13px] text-ink-2">Measured in OKLCH from {c.palette.length} clusters</span><Conf value={c.confidence} source="measured" /></div>
      <H>Roles</H>
      <div className="grid grid-cols-2 gap-3">
        {Object.entries(c.roles).filter(([, h]) => h).map(([role, hex]) => <Swatch key={role} hex={hex!} label={role} sub={`${hex} · ${fmtOklch(hexToLch(hex!))}`} />)}
      </div>
      <H>Palette</H>
      <div className="grid grid-cols-2 gap-3">
        {c.palette.map((s) => <Swatch key={s.hex} hex={s.hex} label={`${s.name} · ${(s.weight * 100).toFixed(1)}%`} sub={fmtOklch(s.oklch)} />)}
      </div>
      <H>Contrast</H>
      {c.contrast.map((p, i) => (
        <div key={i} className="flex items-center gap-3 py-1.5 text-[13px]">
          <span className="rounded-md px-2 py-1 text-[12px] font-medium" style={{ background: p.pair[1], color: p.pair[0] }}>Aa</span>
          <span className="mono text-[12px] text-ink-2">{p.pair[0]} on {p.pair[1]}</span>
          <span className={cx("mono ml-auto text-[12px]", p.aa ? "text-ok" : "text-err")}>{p.ratio}:1 {p.aa ? "AA" : "fail"}</span>
        </div>
      ))}
      <H>Mood</H>
      <div className="text-[13px]">{c.mood.dark ? "Dark" : "Light"} · {c.mood.temperature} · {c.mood.saturation}</div>
      {c.gradient && <><H>Gradient</H><div className="h-10 rounded-lg" style={{ background: `linear-gradient(${c.gradient.angle}deg, ${c.gradient.from}, ${c.gradient.to})` }} /><div className="mono text-[11px] text-muted mt-1">{c.gradient.angle}° · {c.gradient.from} → {c.gradient.to}</div></>}
    </div>
  );
}

function MaterialTab({ g }: { g: Genome }) {
  const m = g.material;
  return (
    <div>
      <H>Detected effects</H>
      {m.effects.length ? m.effects.map((e) => <Row key={e.name} k={e.name} v="" c={{ confidence: e.confidence, source: "measured" }} />) : <p className="text-[12.5px] text-muted">Flat — no notable surface effects.</p>}
      <H>Raw measurements</H>
      <div className="space-y-1.5">
        <Meter label="Grain" value={m.grain} /><Meter label="Glow" value={m.glow} /><Meter label="Glass" value={m.glass} />
        <Meter label="Soft shadow" value={m.shadow} /><Meter label="Hard shadow" value={m.hardShadow ?? 0} /><Meter label="Outline" value={m.outline ?? 0} /><Meter label="Flatness" value={m.flatness} />
      </div>
    </div>
  );
}

export function CurvePlot({ bezier, samples, size = 120 }: { bezier: [number, number, number, number]; samples?: number[]; size?: number }) {
  const pad = 10, S = size - pad * 2;
  const pts = Array.from({ length: 41 }, (_, i) => { const x = i / 40; return `${pad + x * S},${pad + (1 - bezierY(x, bezier)) * S}`; }).join(" ");
  return (
    <svg width={size} height={size} className="shrink-0 rounded-lg bg-bg-2 border border-line-soft">
      <line x1={pad} y1={pad + S} x2={pad + S} y2={pad} stroke="#3a3129" strokeDasharray="3 3" />
      <polyline points={pts} fill="none" stroke="#ff8a3d" strokeWidth={2} />
      {samples?.map((y, i) => <circle key={i} cx={pad + (i / (samples.length - 1)) * S} cy={pad + (1 - y) * S} r={1.8} fill="#86a9ff" />)}
      <circle cx={pad + bezier[0] * S} cy={pad + (1 - bezier[1]) * S} r={2.5} fill="#cdc2b5" />
      <circle cx={pad + bezier[2] * S} cy={pad + (1 - bezier[3]) * S} r={2.5} fill="#cdc2b5" />
    </svg>
  );
}

function MotionTab({ g }: { g: Genome }) {
  const m = g.motion;
  if (!m) return <p className="text-[13px] text-muted mt-4">Static reference — no motion to extract. Throw a reel or a screen recording (Ctrl+Shift+B) to get frame-level curves.</p>;
  const fitted = m.curves.filter((c) => c.property !== "cut");
  const maxE = Math.max(...m.energy, 0.0001);
  return (
    <div>
      <div className="flex items-center gap-2 mt-2 text-[13px] text-ink-2">{(m.durationMs / 1000).toFixed(1)}s sampled at {m.fps} fps · {m.scenes.length} scene{m.scenes.length === 1 ? "" : "s"} · {fitted.length} fitted curve{fitted.length === 1 ? "" : "s"} <Conf value={m.confidence} source="measured" /></div>
      {m.energy.length > 0 && (
        <>
          <H>Motion energy over time</H>
          <svg viewBox={`0 0 ${m.energy.length} 40`} preserveAspectRatio="none" className="w-full h-14 rounded-lg bg-bg-2 border border-line-soft">
            <polyline points={m.energy.map((e, i) => `${i},${40 - (e / maxE) * 36}`).join(" ")} fill="none" stroke="#86a9ff" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            {m.curves.map((c, i) => <rect key={i} x={(c.start_ms / m.durationMs) * m.energy.length} y={0} width={Math.max(0.5, (c.duration_ms / m.durationMs) * m.energy.length)} height={40} fill={c.property === "cut" ? "#ff7066" : "#ff8a3d"} opacity={0.15} />)}
          </svg>
        </>
      )}
      <H>Curves</H>
      <div className="space-y-3">
        {m.curves.slice(0, 16).map((c, i) => c.property === "cut" ? (
          <div key={i} className="mono text-[12px] text-err">✂ hard cut at {(c.start_ms / 1000).toFixed(2)}s</div>
        ) : (
          <div key={i} className="flex gap-3 items-center raised rounded-xl p-2.5">
            <CurvePlot bezier={c.bezier} samples={c.samples} size={92} />
            <div className="min-w-0 text-[12.5px] space-y-0.5">
              <div className="text-ink font-medium">{c.target} · {c.property} {c.direction}</div>
              <div className="mono text-[11.5px] text-accent-2 truncate">{c.easing}</div>
              <div className="text-muted">{c.named}</div>
              <div className="mono text-[11px] text-muted">{c.duration_ms}ms @ {(c.start_ms / 1000).toFixed(2)}s{c.stagger_ms ? ` · stagger ${c.stagger_ms}ms` : ""} · fit err {(c.fit_error * 100).toFixed(1)}%</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StackTab({ g, r }: { g: Genome; r: Reference }) {
  return (
    <div>
      <p className="text-[12.5px] text-muted mt-2">Top implementations, never a single answer. Evidence is combined (noisy-OR); live DOM fingerprints outweigh pixels.</p>
      <div className="mt-3 space-y-2">
        {g.stack.map((s) => (
          <div key={s.name} className="raised rounded-xl p-3">
            <div className="flex items-center gap-2"><span className="text-[14px] font-medium">{s.name}</span><Conf value={s.confidence} /></div>
            <div className="text-[12px] text-muted mt-1">{s.evidence}</div>
          </div>
        ))}
      </div>
      {r.dom && (
        <>
          <H>Live page facts</H>
          <Row k="Title" v={r.dom.title ?? "—"} />
          <Row k="Generator" v={r.dom.generator ?? "—"} />
          <Row k="Fonts" v={r.dom.fonts.map((f) => f.family).join(", ") || "—"} />
          <Row k="Easings" v={<span className="mono text-[11.5px]">{r.dom.easings.map((e) => e.value).join("  ") || "—"}</span>} />
          <Row k="Durations" v={r.dom.durations.join(", ") || "—"} />
          <Row k="Keyframes" v={r.dom.keyframes} />
          <Row k="Backdrop blur" v={r.dom.backdropBlur} />
          <Row k="Scripts" v={<span className="mono text-[11px]">{r.dom.scripts.length}</span>} />
          <div className="flex flex-wrap gap-1.5 mt-2">{r.dom.customProps.slice(0, 24).map((p) => <span key={p.name} className="mono text-[10.5px] raised rounded px-1.5 py-0.5" title={p.value}>{p.name}</span>)}</div>
        </>
      )}
    </div>
  );
}
