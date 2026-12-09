"use client";
// The desktop floating bag — the whole capture experience without opening the app.
// Sits above Pinterest/Chrome/Figma. Drop an image, a pin, a link or a file on it; it gulps,
// chews (digests in the background) and burps the style name. Click it to peek at the last
// throws; double-click opens the full bag. Drag it anywhere — it snaps to the screen edge.
import { AnimatePresence, motion } from "framer-motion";
import { Check, Circle, ClipboardPaste, Copy, Download, Maximize2, Pause, Play, Sparkles, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MascotState } from "@/lib/bag";
import type { DesktopBridge, MascotMsg, RecentItem } from "@/lib/desktop";
import { kvGet } from "@/lib/store";
import { Mascot } from "./Mascot";

const COMPACT = { w: 116, h: 128 };
const CHIP = { w: 280, h: 170 };
const PEEK = { w: 340, h: 480 };

const IMG_URL = /\.(png|jpe?g|webp|gif|avif)(\?|$)|pinimg\.com|images\.unsplash\.com|cdn\.dribbble\.com|mir-s3-cdn-cf\.behance\.net/i;

export default function FloatBag() {
  const bridge = typeof window !== "undefined" ? (window as unknown as { bagpack?: DesktopBridge }).bagpack : undefined;
  const [m, setM] = useState<MascotMsg>({ state: "idle", progress: 0, queue: 0, reduced: false });
  const [hungry, setHungry] = useState(false);
  const [gulp, setGulp] = useState(false);
  const [peek, setPeek] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [hint, setHint] = useState(true);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const depth = useRef(0);

  useEffect(() => {
    for (const el of [document.documentElement, document.body]) { el.style.background = "transparent"; el.style.backgroundImage = "none"; el.style.overflow = "hidden"; }
    bridge?.onMascot?.(setM);
    bridge?.onFlash?.((t) => { setFlash(t); setTimeout(() => setFlash(null), 2200); });
    const t = setTimeout(() => setHint(false), 5000);
    const blur = () => setPeek(false);
    window.addEventListener("blur", blur);
    return () => { clearTimeout(t); window.removeEventListener("blur", blur); };
  }, [bridge]);

  // Window size follows what's on show; the bag never moves on screen.
  const busyJob = m.recent?.find((r) => r.job && r.job.phase !== "done" && r.job.phase !== "error")?.job;
  const aiChip = busyJob ? `✨ rebuilding · round ${busyJob.round + 1}/${busyJob.rounds}${busyJob.score ? ` · ${busyJob.score.toFixed(2)}` : ""}` : undefined;
  const chip = m.chip ?? flash ?? (m.recording != null ? `REC ${m.recording}s · click to stop` : aiChip ?? (hint ? "Drop anything here" : undefined));
  const size = peek ? PEEK : chip || hungry ? CHIP : COMPACT;
  useEffect(() => { bridge?.floatResize?.(size.w, size.h); }, [bridge, size.w, size.h]);

  const flashMsg = (t: string) => { setFlash(t); setTimeout(() => setFlash(null), 2000); };

  const onDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    depth.current = 0;
    setHungry(false);
    setHint(false);
    setGulp(true); setTimeout(() => setGulp(false), 700);
    const dt = e.dataTransfer;
    const html = dt.getData("text/html");
    const uris = (dt.getData("text/uri-list") || dt.getData("text/plain") || "").split(/\r?\n/).map((s) => s.trim()).filter((s) => /^https?:\/\//.test(s));
    // Image dragged out of a web page (Pinterest, Behance, Dribbble…): the <img src> is the best
    // source; pinimg thumbnails get upgraded to originals in the main process.
    const imgSrc = html.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g, "&");
    const pageLink = html.match(/<a[^>]+href=["'](https?:[^"']+)["']/i)?.[1];
    if (imgSrc && /^https?:/.test(imgSrc) && (/pinimg\.com/.test(imgSrc) || !dt.files.length)) {
      if (await bridge?.floatThrowImageUrl?.(imgSrc, pageLink ?? uris.find((u) => !IMG_URL.test(u)))) return;
    }
    if (dt.files.length) {
      for (const f of [...dt.files]) {
        if (!/^(image|video)\//.test(f.type)) { flashMsg(`Can't digest ${f.name}`); continue; }
        bridge?.floatThrow?.({ data: await f.arrayBuffer(), mime: f.type, name: f.name, via: "drop" });
      }
      return;
    }
    for (const u of uris) {
      if (IMG_URL.test(u) && (await bridge?.floatThrowImageUrl?.(u))) continue;
      bridge?.floatThrow?.({ data: new TextEncoder().encode(u).buffer as ArrayBuffer, mime: "text/uri-list", name: u, via: "drop", sourceUrl: u });
    }
    if (!uris.length && !imgSrc) flashMsg("Nothing I can digest there");
  }, [bridge]);

  // Manual window drag (so the bag stays a drop target everywhere — no OS drag region).
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.screenX, y: e.screenY, moved: false };
    bridge?.floatDragStart?.();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.screenX - d.x, e.screenY - d.y) < 4) return;
    d.moved = true;
    bridge?.floatDrag?.();
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    bridge?.floatDragEnd?.();
    if (d && !d.moved) {
      if (m.recording != null) bridge?.floatRecord?.();
      else setPeek((p) => !p);
    }
  };

  const state = (gulp ? "gulp" : hungry ? "hungry" : m.state) as MascotState;
  return (
    <div
      className="fixed inset-0 select-none"
      style={{ background: "transparent" }}
      onDragEnter={(e) => { e.preventDefault(); depth.current++; setHungry(true); setPeek(false); }}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
      onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setHungry(false); }}
      onDrop={onDrop}
      onKeyDown={(e) => { if (e.key === "Escape") setPeek(false); if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") bridge?.floatClipboard?.(); }}
      tabIndex={-1}
    >
      <AnimatePresence>
        {peek && <Peek m={m} bridge={bridge} onClose={() => setPeek(false)} />}
      </AnimatePresence>
      {hungry && <div className="absolute inset-1 rounded-3xl border-2 border-dashed border-[#ff8a3d]/70 bg-[#ff8a3d]/10 pointer-events-none" />}
      <div className="absolute bottom-1 left-1/2 -translate-x-1/2" style={{ width: 96, height: 112 }}>
        <div
          className="cursor-grab active:cursor-grabbing pt-2"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
          onDoubleClick={() => { setPeek(false); bridge?.floatOpen?.(); }}
          onContextMenu={(e) => { e.preventDefault(); bridge?.floatMenu?.(); }}
          title="Drop anything here · click to peek · double-click to open · drag to move · right-click for menu"
          role="button" aria-label="1GBagpack floating bag"
        >
          <Mascot state={state} progress={m.progress} queue={m.queue} chip={peek ? undefined : chip} reduced={m.reduced} chipAlign="center" forceChip />
        </div>
        {m.recording != null && <span className="absolute top-1 right-0 w-3 h-3 rounded-full bg-[#ff7066] animate-pulse ring-2 ring-black/40" />}
      </div>
    </div>
  );
}

function Peek({ m, bridge, onClose }: { m: MascotMsg; bridge?: DesktopBridge; onClose: () => void }) {
  const recent = m.recent ?? [];
  return (
    <motion.div
      initial={{ opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.96 }}
      transition={{ type: "spring", stiffness: 400, damping: 30 }}
      className="absolute left-2 right-2 top-2 bottom-[118px] rounded-2xl border border-[#3a3129] bg-[#1a1612]/95 backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden text-[#f3ece3]"
      style={{ transformOrigin: "50% 100%" }}
    >
      <div className="px-3 pt-2.5 pb-2 border-b border-[#2b251f] flex items-center gap-2">
        <span className="text-[13px] font-semibold">Bag</span>
        <span className="mono text-[10.5px] text-[#8f8376] truncate">
          {m.paused ? "paused" : m.queue ? `${m.queue} queued${m.pass ? ` · ${m.pass}` : ""}` : "all digested"}
        </span>
        <button onClick={onClose} className="ml-auto text-[#8f8376] hover:text-white text-[12px]" aria-label="Close">✕</button>
      </div>
      <ul className="flex-1 overflow-auto p-1.5 space-y-1">
        {recent.length === 0 && <li className="text-[12px] text-[#8f8376] p-3 text-center">Drag an image from Pinterest (or anywhere) onto the bag.</li>}
        {recent.map((r) => <PeekItem key={r.id} r={r} bridge={bridge} aiReady={!!m.aiReady} />)}
      </ul>
      <div className="grid grid-cols-4 gap-1 p-1.5 border-t border-[#2b251f]">
        <PeekBtn label="Paste" onClick={() => bridge?.floatClipboard?.()}><ClipboardPaste size={14} /></PeekBtn>
        <PeekBtn label={m.recording != null ? "Stop" : "Record"} onClick={() => bridge?.floatRecord?.()}>{m.recording != null ? <Square size={13} /> : <Circle size={13} />}</PeekBtn>
        <PeekBtn label={m.paused ? "Resume" : "Pause"} onClick={() => bridge?.floatPause?.(!m.paused)}>{m.paused ? <Play size={14} /> : <Pause size={14} />}</PeekBtn>
        <PeekBtn label="Open" onClick={() => { onClose(); bridge?.floatOpen?.(); }}><Maximize2 size={14} /></PeekBtn>
      </div>
    </motion.div>
  );
}

const PHASE: Record<string, string> = { queued: "queued", thinking: "studying", writing: "writing page", rendering: "rendering", scoring: "scoring" };

function PeekItem({ r, bridge, aiReady }: { r: RecentItem; bridge?: DesktopBridge; aiReady: boolean }) {
  const [copied, setCopied] = useState(false);
  const job = r.job;
  const busy = !!job && job.phase !== "done" && job.phase !== "error";
  const score = job?.phase === "done" ? job.score : r.aiScore;
  const passed = job?.phase === "done" ? job.passed : r.aiPassed;
  const html = async () => (await kvGet<{ best: { html: string } }>(`ai:${r.id}`))?.best.html;
  const fileName = (r.name.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "rebuild") + ".html";
  return (
    <li className="rounded-xl p-1.5 hover:bg-[#2a241e]/70">
      <div className="flex items-center gap-2">
        <button onClick={() => r.status === "ready" && bridge?.floatOpen?.(r.id)} className="w-12 h-9 rounded-md bg-[#2a241e] overflow-hidden shrink-0" title="Open in the bag">
          {r.thumb && <img src={r.thumb} alt="" className="w-full h-full object-cover" />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[12px] truncate">{r.name}</div>
          {r.status === "ready" && r.family ? (
            <div className="text-[11px] text-[#cdc2b5] truncate">{r.family} <span className="mono text-[10px] text-[#7fd7a2]">{r.conf?.toFixed(2)}</span></div>
          ) : r.status === "failed" ? (
            <div className="text-[11px] text-[#ff7066]">couldn't digest</div>
          ) : (
            <div className="h-1 mt-1.5 rounded-full bg-[#3a3129] overflow-hidden"><div className="h-full bg-[#ff8a3d]" style={{ width: `${Math.max(4, r.progress * 100)}%` }} /></div>
          )}
        </div>
        {r.status === "ready" && !busy && (
          <button onClick={() => bridge?.floatAi?.(r.id)} title={aiReady ? "AI rebuild: write a real page from this reference and verify it" : "Add your Anthropic key or Ollama in Settings first"}
            className={`shrink-0 h-7 px-2 rounded-lg text-[11px] font-medium flex items-center gap-1 ${score !== undefined ? "text-[#cdc2b5] hover:bg-[#3a3129]" : "bg-[#ff8a3d] text-[#1d0f05] hover:bg-[#ffb07a]"}`}>
            <Sparkles size={12} />{score !== undefined ? "Again" : "Rebuild"}
          </button>
        )}
        {busy && <button onClick={() => bridge?.floatAi?.(r.id, true)} title="Stop" className="shrink-0 w-7 h-7 rounded-lg grid place-items-center text-[#8f8376] hover:text-white"><X size={13} /></button>}
      </div>
      {busy && (
        <div className="mt-1.5 pl-14 pr-1">
          <div className="flex justify-between text-[10.5px] text-[#cdc2b5]"><span>✨ round {job!.round + 1}/{job!.rounds} · {PHASE[job!.phase]}</span>{job!.score ? <span className="mono">{job!.score.toFixed(2)}</span> : null}</div>
          <div className="h-1 mt-1 rounded-full bg-[#3a3129] overflow-hidden"><div className="h-full bg-[#86a9ff] transition-[width] duration-500" style={{ width: `${((job!.round + ({ queued: 0, thinking: 0.15, writing: 0.5, rendering: 0.8, scoring: 0.95 } as Record<string, number>)[job!.phase]) / job!.rounds) * 100}%` }} /></div>
        </div>
      )}
      {job?.phase === "error" && <div className="mt-1 pl-14 text-[10.5px] text-[#ff7066] truncate" title={job.error}>✨ {job.error}</div>}
      {!busy && score !== undefined && (
        <div className="mt-1.5 pl-14 flex items-center gap-1">
          <span className={`mono text-[11px] mr-auto ${passed ? "text-[#7fd7a2]" : "text-[#f3c453]"}`}>{passed ? "✓ verified" : "best"} {score.toFixed(3)}</span>
          <button onClick={() => bridge?.floatOpen?.(r.id, "rebuild")} title="Open side-by-side" className="h-6 px-1.5 rounded-md text-[10.5px] text-[#cdc2b5] hover:bg-[#3a3129] flex items-center gap-1"><Maximize2 size={11} />Compare</button>
          <button onClick={async () => { const h = await html(); if (h) { await navigator.clipboard.writeText(h); setCopied(true); setTimeout(() => setCopied(false), 1200); } }} title="Copy HTML" className="h-6 px-1.5 rounded-md text-[10.5px] text-[#cdc2b5] hover:bg-[#3a3129] flex items-center gap-1">{copied ? <Check size={11} /> : <Copy size={11} />}{copied ? "Copied" : "HTML"}</button>
          <button onClick={async () => { const h = await html(); if (h) await bridge?.saveFile?.(fileName, h); }} title="Save HTML file" className="h-6 w-6 rounded-md grid place-items-center text-[#cdc2b5] hover:bg-[#3a3129]"><Download size={11} /></button>
        </div>
      )}
    </li>
  );
}

function PeekBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[#cdc2b5] hover:bg-[#2a241e] hover:text-[#ff8a3d]">
      {children}<span className="text-[10px]">{label}</span>
    </button>
  );
}
