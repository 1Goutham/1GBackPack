"use client";
import { motion } from "framer-motion";
import { Brain, Code2, Download, Play, Settings as Cog, Sparkles, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { aiRebuild, estimateCost, toReactTailwind, type AiIteration, type AiProgress, type AiUsage } from "@/lib/ai-rebuild";
import { getState, patchRef, toast, useBag } from "@/lib/bag";
import { cancelAiJob, loadAi, persistAi, type SavedAi } from "@/lib/ai-jobs";
import { download } from "@/lib/exporter";
import { rasterToDataUrl } from "@/lib/media";
import type { Raster } from "@/lib/perception/raster";
import { diffOverlay } from "@/lib/rebuild/score";
import type { Reference } from "@/lib/types";
import { Button, Code, cx, Meter, Segmented, spring } from "./ui";

type Saved = SavedAi;

export function AiStudio({ r, src }: { r: Reference; src: Raster | null }) {
  const settings = useBag((s) => s.settings);
  const g = r.genome!;
  const [its, setIts] = useState<AiIteration[]>([]);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [progress, setProgress] = useState<AiProgress | null>(null);
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [view, setView] = useState<"live" | "slider" | "side" | "diff" | "code">("live");
  const [split, setSplit] = useState(50);
  const [iterations, setIterations] = useState(3);
  const [reuse, setReuse] = useState(true);
  const [react, setReact] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const running = !!abort.current && progress?.phase !== "done" && progress?.phase !== "error";

  const job = useBag((s) => s.aiJobs[r.id]);
  const bgRunning = !!job && job.phase !== "done" && job.phase !== "error";
  useEffect(() => { loadAi(r.id).then((s) => { if (s) { setSaved(s); setView("slider"); } }); }, [r.id, job?.phase]);

  const ready = settings.provider === "claude" ? !!settings.claudeKey : settings.provider === "ollama";
  const W = src ? Math.min(1440, src.w) : 1440, H = src ? Math.round(W / (src.w / src.h)) : 900;

  const run = async () => {
    if (!src) return;
    const ac = new AbortController();
    abort.current = ac;
    setIts([]); setSel(null); setReact(null); setUsage(null); setView("live");
    setProgress({ phase: "thinking", iteration: 0 });
    try {
      const res = await aiRebuild({
        src, genome: g, settings, iterations, threshold: settings.threshold, reusePhotos: reuse, signal: ac.signal,
        onProgress: (p) => setProgress((cur) => ({ ...cur, ...p, thinking: p.thinking ?? (p.phase === "thinking" ? cur?.thinking : undefined) })),
        onIteration: (it, u) => { setIts((x) => [...x, it]); setUsage(u); },
      });
      const sv = await persistAi(r, res, settings, W, H);
      if (sv) { setSaved(sv); setView("slider"); }
      setProgress({ phase: "done", iteration: res.all.length });
    } catch (e) {
      if (!ac.signal.aborted) { setProgress({ phase: "error", iteration: 0, message: (e as Error).message }); toast(`AI rebuild: ${(e as Error).message}`, "error"); }
      else setProgress({ phase: "done", iteration: 0 });
    } finally {
      abort.current = null;
    }
  };

  const bestIdx = its.length ? its.reduce((b, x, i) => (x.score > its[b].score ? i : b), 0) : -1;
  const active: AiIteration | undefined = its[sel ?? bestIdx];
  const html = progress?.phase === "writing" || progress?.phase === "rendering" ? progress.partialHtml ?? active?.html ?? saved?.best.html : active?.html ?? saved?.best.html;
  const score = active ?? (saved ? { ...saved.best, i: saved.iterations.length - 1 } : null);
  // Saved (e.g. background) result: render its HTML once so slider/diff work without re-running.
  const [savedRender, setSavedRender] = useState<Raster | null>(null);
  useEffect(() => {
    let live = true;
    if (!its.length && saved) import("@/lib/ai-rebuild").then(({ renderHtml }) => renderHtml(saved.best.html, saved.w, saved.h)).then((x) => live && setSavedRender(x)).catch(() => {});
    return () => { live = false; };
  }, [saved, its.length]);
  const shown = active?.render ?? savedRender;
  const renderUrl = useMemo(() => (shown ? rasterToDataUrl(shown) : null), [shown]);
  const srcUrl = useMemo(() => (src ? rasterToDataUrl(src) : null), [src]);
  const diffUrl = useMemo(() => (src && shown && view === "diff" ? rasterToDataUrl(diffOverlay(src, shown)) : null), [src, shown, view]);
  const cost = usage ? estimateCost(usage, settings.claudeModel) : saved ? estimateCost(saved.usage, saved.model) : null;
  const passed = score && score.score >= settings.threshold;
  const fileBase = r.name.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "rebuild";

  if (!ready && !saved) {
    return (
      <div className="flex-1 grid place-items-center p-8">
        <div className="max-w-md text-center">
          <Sparkles className="mx-auto text-accent" size={28} />
          <h3 className="text-[17px] font-semibold mt-3">AI rebuild needs a model</h3>
          <p className="text-[13px] text-muted mt-2">A model reads the reference (real text, fonts, layout) and writes a working HTML page from the measured genome. 1GBagpack renders it, scores it against the original, and sends the differences back until it matches. Add your Anthropic key, or point it at local Ollama, in Settings.</p>
          <Button variant="primary" className="mt-4" onClick={() => window.dispatchEvent(new CustomEvent("bagpack:settings"))}><Cog size={15} /> Open Settings</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 grid xl:grid-cols-[minmax(0,1.3fr)_minmax(400px,1fr)]">
      <div className="min-h-0 overflow-auto p-4 bg-bg-2 border-b xl:border-b-0 xl:border-r border-line-soft">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Segmented size="sm" value={view} onChange={setView} options={[
            { value: "live", label: "Live page" }, { value: "slider", label: "Slider" }, { value: "side", label: "Side by side" }, { value: "diff", label: "Diff" }, { value: "code", label: "HTML" },
          ]} />
          {sel !== null && <Button size="sm" onClick={() => setSel(null)}>Show best</Button>}
          <span className="ml-auto mono text-[11px] text-muted">{W}×{H}px canvas</span>
        </div>
        {view === "live" || ((view === "slider" || view === "side" || view === "diff") && !shown) ? (
          <Frame html={html} w={W} h={H} streaming={progress?.phase === "writing"} placeholder={src ? <img src={srcUrl ?? ""} alt="reference" className="w-full opacity-30" /> : null} />
        ) : view === "code" ? (
          html ? <Code code={html} name={`${fileBase}.html`} lang="html" /> : null
        ) : view === "side" ? (
          <div className="grid grid-cols-2 gap-2">
            <Fig label="reference">{srcUrl && <img src={srcUrl} alt="reference" className="w-full block" />}</Fig>
            <Fig label={`AI rebuild${active ? ` · v${active.i + 1}` : " · best"}`}>{renderUrl && <img src={renderUrl} alt="rebuild" className="w-full block" />}</Fig>
          </div>
        ) : view === "diff" ? (
          <Fig label="where it still differs (red)">
            <div className="relative">{srcUrl && <img src={srcUrl} alt="" className="w-full block opacity-50" />}{diffUrl && <img src={diffUrl} alt="diff" className="absolute inset-0 w-full h-full" />}</div>
          </Fig>
        ) : (
          <Fig label={`reference ◀ ▶ AI rebuild ${active ? `v${active.i + 1}` : "(best)"}`}>
            <div className="relative select-none" onPointerDown={(e) => { const b = e.currentTarget.getBoundingClientRect(); setSplit(((e.clientX - b.left) / b.width) * 100); }}
              onPointerMove={(e) => { if (e.buttons !== 1) return; const b = e.currentTarget.getBoundingClientRect(); setSplit(Math.max(0, Math.min(100, ((e.clientX - b.left) / b.width) * 100))); }}>
              {renderUrl && <img src={renderUrl} alt="rebuild" className="w-full block" draggable={false} />}
              {srcUrl && <img src={srcUrl} alt="reference" className="absolute inset-0 w-full h-full" draggable={false} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />}
              <div className="absolute inset-y-0 w-0.5 bg-accent" style={{ left: `${split}%` }}><span className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-accent shadow" /></div>
            </div>
          </Fig>
        )}
        <p className="text-[11.5px] text-muted mt-2">Scores come from rendering the page in a real browser engine{typeof window !== "undefined" && (window as unknown as { bagpack?: unknown }).bagpack ? " (Chromium)" : " (DOM rasteriser)"} and comparing pixels with the reference. Labelled a study — credit the original.</p>
      </div>

      <div className="min-h-0 overflow-auto p-4 space-y-4">
        <section className="panel p-3.5">
          <div className="flex items-center gap-2">
            {bgRunning ? (
              <Button variant="soft" onClick={() => cancelAiJob(r.id)}><Square size={14} /> Stop background rebuild</Button>
            ) : running ? (
              <Button variant="soft" onClick={() => abort.current?.abort()}><Square size={14} /> Stop</Button>
            ) : (
              <Button variant="primary" onClick={run} disabled={!src || !ready}><Play size={15} /> {saved || its.length ? "Rebuild again" : "Run AI rebuild"}</Button>
            )}
            <label className="text-[12px] text-muted flex items-center gap-1.5 ml-1">rounds
              <select value={iterations} onChange={(e) => setIterations(+e.target.value)} className="bg-bg-2 border border-line rounded-md h-7 px-1 text-ink">{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select>
            </label>
            <label className="text-[12px] text-muted flex items-center gap-1.5 ml-auto" title="Use crops of the reference's photos inside the rebuild"><input type="checkbox" checked={reuse} onChange={(e) => setReuse(e.target.checked)} /> reuse photos</label>
          </div>
          <div className="text-[11.5px] text-muted mt-2">
            {settings.provider === "claude" ? `${settings.claudeModel} · your key` : `${settings.ollamaModel} · local Ollama`}
            {usage || saved ? ` · ${((usage ?? saved!.usage).input + (usage ?? saved!.usage).cacheRead + (usage ?? saved!.usage).cacheWrite).toLocaleString()} in / ${(usage ?? saved!.usage).output.toLocaleString()} out tokens` : ""}
            {cost !== null ? ` · ≈ $${cost.toFixed(2)}` : ""}
          </div>
          {bgRunning && !progress && (
            <div className="mt-3 rounded-xl bg-bg-2 border border-line-soft p-3 text-[12.5px] flex items-center gap-2">
              <Brain size={14} className="text-info animate-pulse" /> Rebuilding in the background (started from the floating bag): round {job!.round + 1} of {job!.rounds}{job!.score ? ` · best ${job!.score.toFixed(3)}` : ""}…
            </div>
          )}
          {progress && progress.phase !== "done" && (
            <div className="mt-3 rounded-xl bg-bg-2 border border-line-soft p-3">
              <div className="flex items-center gap-2 text-[12.5px]">
                {progress.phase === "thinking" ? <Brain size={14} className="text-info animate-pulse" /> : progress.phase === "error" ? null : <Code2 size={14} className="text-accent animate-pulse" />}
                <span className={progress.phase === "error" ? "text-err" : "text-ink"}>
                  {progress.phase === "error" ? progress.message
                    : `Round ${progress.iteration + 1}: ${{ thinking: "studying the reference…", writing: "writing the page…", rendering: "rendering in a real browser…", scoring: "scoring against the reference…" }[progress.phase]}`}
                </span>
              </div>
              {progress.phase === "thinking" && progress.thinking && <p className="text-[11.5px] text-muted mt-2 line-clamp-4 italic">{progress.thinking}</p>}
              {progress.phase === "writing" && progress.message && <p className="text-[11.5px] text-ink-2 mt-2">{progress.message}</p>}
            </div>
          )}
        </section>

        {score && (
          <section>
            <div className="flex items-center gap-3 mb-2">
              <div className={cx("mono text-[28px] font-semibold tabular-nums", passed ? "text-ok" : "text-warn")}>{score.score.toFixed(3)}</div>
              <div className="text-[12px] text-muted leading-tight">{passed ? "verified match" : "best so far"}<br />threshold {settings.threshold}</div>
            </div>
            <div className="space-y-1.5">
              <Meter label="SSIM" value={score.ssim} tone={score.ssim >= 0.85 ? "ok" : "warn"} />
              <Meter label="Layout" value={score.layout} tone={score.layout >= 0.8 ? "ok" : "warn"} />
              <Meter label={`Palette ΔE ${score.palette.toFixed(1)}`} value={Math.max(0, 1 - score.palette / 20)} tone={score.palette <= 3 ? "ok" : "warn"} />
            </div>
          </section>
        )}

        {(its.length > 0 || saved) && (
          <section>
            <h3 className="text-[11.5px] uppercase tracking-[0.08em] text-muted mb-2">Rounds</h3>
            <div className="grid grid-cols-3 gap-2">
              {(its.length ? its : []).map((it, k) => (
                <motion.button key={it.i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring} onClick={() => { setSel(k); if (view === "live") setView("slider"); }}
                  className={cx("text-left rounded-lg overflow-hidden border", (sel ?? bestIdx) === k ? "border-accent" : "border-line-soft hover:border-line")}>
                  <img src={rasterToDataUrl(it.render)} alt="" className="w-full block aspect-[16/10] object-cover object-top" />
                  <div className="px-2 py-1"><div className="flex justify-between"><span className="mono text-[10.5px] text-muted">v{it.i + 1}{k === bestIdx ? " · best" : ""}</span><span className="mono text-[11px] tabular-nums">{it.score.toFixed(3)}</span></div><div className="text-[10.5px] text-ink-2 line-clamp-2">{it.note}</div></div>
                </motion.button>
              ))}
              {!its.length && saved && saved.iterations.map((it) => (
                <div key={it.i} className="rounded-lg border border-line-soft px-2 py-1.5"><div className="flex justify-between"><span className="mono text-[10.5px] text-muted">v{it.i + 1}</span><span className="mono text-[11px]">{it.score.toFixed(3)}</span></div><div className="text-[10.5px] text-ink-2 line-clamp-2">{it.note}</div></div>
              ))}
            </div>
          </section>
        )}

        {html && !running && (
          <section className="space-y-2">
            <h3 className="text-[11.5px] uppercase tracking-[0.08em] text-muted">Export</h3>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="sm" onClick={async () => {
                download(`${fileBase}.html`, html, "text/html");
                const cur = getState().refs.find((x) => x.id === r.id);
                const rb = [...(cur?.rebuilds ?? [])];
                const k = rb.map((b) => b.target).lastIndexOf("ai-html");
                if (k >= 0) { rb[k] = { ...rb[k], exported: true }; await patchRef(r.id, { rebuilds: rb }); }
              }}><Download size={13} /> HTML page</Button>
              <Button variant="soft" size="sm" disabled={converting || !ready} onClick={async () => {
                setConverting(true);
                try { setReact(await toReactTailwind(html, settings, fileBase.replace(/-/g, "").replace(/^\d+/, "") || "Rebuild", () => {}, new AbortController().signal)); }
                catch (e) { toast((e as Error).message, "error"); }
                setConverting(false);
              }}><Code2 size={13} /> {converting ? "Converting…" : "Convert to React + Tailwind"}</Button>
              <Button variant="soft" size="sm" onClick={() => { navigator.clipboard?.writeText(html); toast("HTML copied", "ok"); }}>Copy HTML</Button>
            </div>
            {react && <Code code={react} name={`${fileBase.replace(/-/g, "")}.tsx`} lang="tsx" />}
          </section>
        )}
      </div>
    </div>
  );
}

/** Sandboxed live preview (no scripts, opaque origin). Scales the fixed canvas to fit. */
function Frame({ html, w, h, streaming, placeholder }: { html?: string; w: number; h: number; streaming?: boolean; placeholder: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / w));
    ro.observe(el);
    return () => ro.disconnect();
  }, [w]);
  return (
    <div ref={box} className="relative rounded-lg overflow-hidden border border-line-soft bg-white" style={{ aspectRatio: `${w} / ${h}` }}>
      {html ? (
        <iframe title="AI rebuild" sandbox="" srcDoc={html} className="absolute top-0 left-0 border-0 origin-top-left" style={{ width: w, height: h, transform: `scale(${scale})` }} />
      ) : <div className="absolute inset-0 grid place-items-center bg-bg">{placeholder}</div>}
      {streaming && <div className="absolute top-2 right-2 mono text-[10.5px] bg-accent text-accent-ink rounded px-1.5 py-0.5 animate-pulse">writing…</div>}
    </div>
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
