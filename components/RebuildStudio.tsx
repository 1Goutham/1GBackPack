"use client";
import { motion } from "framer-motion";
import { CheckCircle2, Download, Play, RotateCcw, XCircle, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getState, patchRef, rasterFor, useBag } from "@/lib/bag";
import { download } from "@/lib/exporter";
import { rasterToDataUrl } from "@/lib/media";
import type { Raster } from "@/lib/perception/raster";
import { compile, TARGETS, type TargetId } from "@/lib/rebuild/compile";
import { sceneFromGenome, verifyLoop, type LoopStep } from "@/lib/rebuild/loop";
import { renderScene } from "@/lib/rebuild/render";
import { diffOverlay } from "@/lib/rebuild/score";
import type { RebuildSummary } from "@/lib/types";
import { AiStudio } from "./AiStudio";
import { Button, Code, cx, Meter, Segmented, spring } from "./ui";

export function RebuildStudio({ id, onClose }: { id: string; onClose: () => void }) {
  const r = useBag((s) => s.refs.find((x) => x.id === id));
  const settings = useBag((s) => s.settings);
  const [target, setTarget] = useState<TargetId>("react");
  const [mode, setMode] = useState<"ai" | "skeleton">("ai");
  const [src, setSrc] = useState<Raster | null>(null);
  const [steps, setSteps] = useState<LoopStep[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [view, setView] = useState<"slider" | "side" | "diff" | "live">("slider");
  const [split, setSplit] = useState(50);
  const ran = useRef(false);

  const g = r?.genome;
  const verifiable = !!r && r.kind !== "blend";

  const run = useCallback(async () => {
    if (!r?.genome) return;
    setRunning(true); setSteps([]); setSel(null);
    const source = src ?? (verifiable ? await rasterFor(r, 1440) : null);
    if (source && !src) setSrc(source);
    if (!source) {
      // Blends have no source to verify against: render once and report it as unverified.
      setSteps([{ iteration: { i: 0, score: 0, ssim: 0, palette: 0, layout: 0, action: "rendered (no source to verify against)", boxes: g!.structure.layout.length }, scene: sceneFromGenome(g!), render: renderScene(sceneFromGenome(g!), 640), score: { total: 0, ssim: 0, palette: 0, paletteDE: 0, layout: 0, tiles: new Float32Array(), tw: 0, th: 0 } }]);
      setRunning(false);
      return;
    }
    const acc: LoopStep[] = [];
    await verifyLoop(source, sceneFromGenome(r.genome), {
      threshold: settings.threshold, budget: settings.budget,
      onStep: async (s) => { acc.push(s); setSteps([...acc]); await new Promise((res) => setTimeout(res, 60)); },
    });
    const last = acc[acc.length - 1];
    const summary: RebuildSummary = { at: Date.now(), target, score: last.iteration.score, passed: last.iteration.score >= settings.threshold, iterations: acc.map((s) => s.iteration) };
    const cur = getState().refs.find((x) => x.id === r.id);
    await patchRef(r.id, { rebuilds: [...(cur?.rebuilds ?? []), summary].slice(-20) });
    setRunning(false);
  }, [r, src, verifiable, settings.threshold, settings.budget, target, g]);

  useEffect(() => { if (!ran.current && r?.genome) { ran.current = true; run(); } }, [r?.genome, run]);

  const active = steps[sel ?? steps.length - 1];
  const scene = active?.scene ?? (g ? sceneFromGenome(g) : null);
  const code = useMemo(() => (g && scene ? compile(target, g, scene, r!.name) : ""), [g, scene, target, r]);
  const html = useMemo(() => (g && scene ? compile("html", g, scene, r!.name) : ""), [g, scene, r]);
  const renderUrl = useMemo(() => (scene && src ? rasterToDataUrl(renderScene(scene, Math.min(960, src.w))) : active ? rasterToDataUrl(renderScene(active.scene, 960)) : null), [scene, src, active]);
  const srcUrl = useMemo(() => (src ? rasterToDataUrl(src) : null), [src]);
  const diffUrl = useMemo(() => (src && scene && view === "diff" ? rasterToDataUrl(diffOverlay(src, renderScene(scene, 480))) : null), [src, scene, view]);

  if (!r || !g) return null;
  const last = steps[steps.length - 1]?.iteration;
  const passed = last && verifiable && last.score >= settings.threshold;
  const ext = TARGETS.find((t) => t.id === target)!;
  const fileName = target === "react" ? `${r.name.replace(/[^a-zA-Z0-9]/g, "") || "Rebuild"}.tsx` : target === "gsap" ? "timeline.js" : target === "html" ? "rebuild.html" : target === "glsl" ? "genome.frag" : target === "figma" ? "figma-variables.json" : target;

  return (
    <motion.div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div role="dialog" aria-label="Rebuild studio" initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={spring}
        className="absolute inset-2 sm:inset-4 lg:inset-6 panel flex flex-col overflow-hidden">
        <header className="flex items-center gap-3 px-4 h-14 border-b border-line-soft shrink-0">
          <div className="min-w-0">
            <div className="text-[15px] font-medium truncate">Rebuild studio · {r.name}</div>
            <div className="text-[11.5px] text-muted">{mode === "ai" ? "A model writes a real page from the reference + genome; we render it, score it and feed the differences back." : `Measured skeleton: render → compare → repair until ≥ ${settings.threshold} or ${settings.budget} iterations.`} Labelled a study; credit the original.</div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {verifiable && <Segmented value={mode} onChange={setMode} options={[{ value: "ai", label: "AI rebuild" }, { value: "skeleton", label: "Skeleton" }]} />}
            {mode === "skeleton" && last && verifiable && (
              <div className={cx("flex items-center gap-1.5 rounded-lg px-2.5 h-9 border", passed ? "border-ok/40 text-ok bg-ok/10" : "border-warn/40 text-warn bg-warn/10")}>
                {passed ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                <span className="mono text-[18px] font-semibold tabular-nums">{last.score.toFixed(3)}</span>
                <span className="text-[11.5px]">{running ? "repairing…" : passed ? "verified" : "below threshold"}</span>
              </div>
            )}
            {mode === "skeleton" && <Button variant="soft" onClick={run} disabled={running}>{running ? <RotateCcw size={15} className="animate-spin" /> : <Play size={15} />} {running ? "Running" : "Re-run"}</Button>}
            <Button aria-label="Close" onClick={onClose}><X size={17} /></Button>
          </div>
        </header>
        {mode === "ai" && verifiable ? <AiStudio r={r} src={src} /> : (
        <div className="flex-1 min-h-0 grid xl:grid-cols-[minmax(0,1.2fr)_minmax(420px,1fr)]">
          <div className="min-h-0 overflow-auto p-4 bg-bg-2 border-b xl:border-b-0 xl:border-r border-line-soft">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <Segmented size="sm" value={view} onChange={setView} options={[
                ...(verifiable ? [{ value: "slider" as const, label: "Slider" }, { value: "side" as const, label: "Side by side" }, { value: "diff" as const, label: "Diff overlay" }] : []),
                { value: "live" as const, label: "Live HTML" },
              ]} />
              {sel !== null && <Button size="sm" onClick={() => setSel(null)}>Show latest</Button>}
            </div>
            {view === "live" || !verifiable ? (
              <div className="rounded-lg overflow-hidden border border-line-soft bg-white">
                <iframe title="Rebuild preview" srcDoc={html} sandbox="allow-scripts" className="w-full block" style={{ aspectRatio: g.structure.aspect }} />
              </div>
            ) : view === "side" ? (
              <div className="grid grid-cols-2 gap-2">
                <Fig label="source">{srcUrl && <img src={srcUrl} alt="source" className="w-full block" />}</Fig>
                <Fig label={`rebuild · iteration ${active?.iteration.i ?? 0}`}>{renderUrl && <img src={renderUrl} alt="rebuild" className="w-full block" />}</Fig>
              </div>
            ) : view === "diff" ? (
              <Fig label="per-pixel ΔE (red = differs)">
                <div className="relative">{srcUrl && <img src={srcUrl} alt="source" className="w-full block opacity-50" />}{diffUrl && <img src={diffUrl} alt="diff" className="absolute inset-0 w-full h-full" style={{ imageRendering: "pixelated" }} />}</div>
              </Fig>
            ) : (
              <Fig label={`source ◀ ▶ rebuild (iteration ${active?.iteration.i ?? 0})`}>
                <div className="relative select-none" onPointerMove={(e) => { if (e.buttons !== 1) return; const b = e.currentTarget.getBoundingClientRect(); setSplit(Math.max(0, Math.min(100, ((e.clientX - b.left) / b.width) * 100))); }}
                  onPointerDown={(e) => { const b = e.currentTarget.getBoundingClientRect(); setSplit(((e.clientX - b.left) / b.width) * 100); }}>
                  {renderUrl && <img src={renderUrl} alt="rebuild" className="w-full block" draggable={false} />}
                  {srcUrl && <img src={srcUrl} alt="source" className="absolute inset-0 w-full h-full object-fill" draggable={false} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />}
                  <div className="absolute inset-y-0 w-0.5 bg-accent cursor-ew-resize" style={{ left: `${split}%` }}><span className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-accent shadow" /></div>
                  <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(+e.target.value)} aria-label="Compare slider" className="absolute inset-x-0 bottom-0 opacity-0" />
                </div>
              </Fig>
            )}
            {verifiable && <p className="text-[11.5px] text-muted mt-2">The score is computed on the rendered scene shown here (text is scored as ink-weighted line bands). Live HTML is the same layout with real text.</p>}
          </div>
          <div className="min-h-0 overflow-auto p-4 space-y-4">
            {verifiable && last && (
              <section>
                <h3 className="text-[11.5px] uppercase tracking-[0.08em] text-muted mb-2">Metrics (latest)</h3>
                <div className="space-y-1.5">
                  <Meter label="SSIM" value={last.ssim} tone={last.ssim >= 0.85 ? "ok" : "warn"} />
                  <Meter label="Layout overlap" value={last.layout} tone={last.layout >= 0.8 ? "ok" : "warn"} />
                  <Meter label={`Palette ΔE ${last.palette.toFixed(1)}`} value={Math.max(0, 1 - last.palette / 20)} tone={last.palette <= 3 ? "ok" : "warn"} />
                </div>
              </section>
            )}
            {verifiable && (
              <section>
                <h3 className="text-[11.5px] uppercase tracking-[0.08em] text-muted mb-2">Repair iterations</h3>
                <ol className="relative border-l border-line ml-2">
                  {steps.map((s, i) => (
                    <li key={i} className="pl-4 pb-2.5 relative">
                      <span className={cx("absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full", s.iteration.score >= settings.threshold ? "bg-ok" : "bg-accent")} />
                      <button onClick={() => setSel(i)} className={cx("text-left w-full rounded-lg px-2 py-1", (sel ?? steps.length - 1) === i ? "bg-raised" : "hover:bg-raised/60")}>
                        <div className="flex items-center gap-2"><span className="mono text-[11px] text-muted">#{s.iteration.i}</span><span className="mono text-[13px] tabular-nums">{s.iteration.score.toFixed(3)}</span><span className="mono text-[10.5px] text-muted">{s.iteration.boxes} boxes</span></div>
                        <div className="text-[12px] text-ink-2">{s.iteration.action}</div>
                      </button>
                    </li>
                  ))}
                  {running && <li className="pl-4 text-[12px] text-muted">…</li>}
                </ol>
              </section>
            )}
            <section>
              <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                <h3 className="text-[11.5px] uppercase tracking-[0.08em] text-muted">Target</h3>
                <Button size="sm" variant="primary" disabled={!code} onClick={async () => {
                  download(fileName, code);
                  const cur = getState().refs.find((x) => x.id === r.id);
                  const rb = [...(cur?.rebuilds ?? [])];
                  if (rb.length) { rb[rb.length - 1] = { ...rb[rb.length - 1], exported: true, target }; await patchRef(r.id, { rebuilds: rb }); }
                }}><Download size={13} /> Export {ext.label}</Button>
              </div>
              <div className="flex flex-wrap gap-1 mb-3">
                {TARGETS.map((t) => <button key={t.id} onClick={() => setTarget(t.id)} className={cx("text-[12px] rounded-md px-2 h-7 border", target === t.id ? "border-accent/50 text-accent bg-accent/10" : "border-line text-muted hover:text-ink")}>{t.label}</button>)}
              </div>
              <Code code={code} name={fileName} lang={ext.lang} />
            </section>
          </div>
        </div>
        )}
      </motion.div>
    </motion.div>
  );
}

function Fig({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <figure className="rounded-lg overflow-hidden border border-line-soft bg-bg">
      {children}
      <figcaption className="mono text-[10.5px] text-muted px-2 py-1 border-t border-line-soft">{label}</figcaption>
    </figure>
  );
}
