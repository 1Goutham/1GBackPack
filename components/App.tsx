"use client";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, FolderOpen, Link2, Pause, Play, Search, Settings as Cog, Sparkles, Video, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { boot, desktop, getState, mascotState, setHungry, setPaused, setRecording as setBagRecording, throwBlob, throwFiles, throwUrl, toast, useBag } from "@/lib/bag";
import { captureScreen } from "@/lib/media";
import { cancelAiJob, startAiJob } from "@/lib/ai-jobs";
import { BagView } from "./BagView";
import { BlendView } from "./BlendView";
import { Inspector } from "./Inspector";
import { Mascot } from "./Mascot";
import { RebuildStudio } from "./RebuildStudio";
import { SettingsView } from "./SettingsView";
import { TasteView } from "./TasteView";
import { Button, cx, inputCls, Segmented, spring } from "./ui";

export type View = "bag" | "taste" | "blend" | "settings";

export default function App() {
  const ready = useBag((s) => s.ready);
  const [view, setView] = useState<View>("bag");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [rebuildId, setRebuildId] = useState<string | null>(null);
  const [recording, setRecording] = useState<{ s: number; stop: AbortController } | null>(null);
  const [urlOpen, setUrlOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => { boot(); setIsDesktop(!!desktop()); }, []);

  // ---- global drag & drop: the whole window is the bag's mouth
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files") || e.dataTransfer?.types.includes("text/uri-list")) { depth++; setHungry(true); } };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setHungry(false); };
    const over = (e: DragEvent) => e.preventDefault();
    const drop = async (e: DragEvent) => {
      e.preventDefault(); depth = 0; setHungry(false);
      const dt = e.dataTransfer;
      if (!dt) return;
      if (dt.files.length) return throwFiles(dt.files, "drop");
      const uri = dt.getData("text/uri-list") || dt.getData("text/plain");
      if (uri && /^https?:\/\//.test(uri.trim())) return throwUrl(uri.trim().split("\n")[0]);
    };
    const paste = async (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) { e.preventDefault(); return throwFiles(files, "paste"); }
      const text = e.clipboardData?.getData("text/plain")?.trim();
      if (text && /^https?:\/\/\S+$/.test(text)) { e.preventDefault(); throwUrl(text); }
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragenter", enter); window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); window.removeEventListener("paste", paste);
    };
  }, []);

  const recRef = useRef<AbortController | null>(null);
  const capture = useCallback(async (mode: "still" | "record") => {
    try {
      if (mode === "record") {
        if (recRef.current) { recRef.current.abort(); return; } // second press stops
        const stop = new AbortController();
        recRef.current = stop;
        setRecording({ s: 0, stop }); setBagRecording(0);
        const blob = await captureScreen("record", 30, (s) => { setRecording({ s, stop }); setBagRecording(Math.round(s)); }, stop.signal);
        recRef.current = null; setRecording(null); setBagRecording(null);
        await throwBlob(blob, `Screen recording ${new Date().toLocaleTimeString()}`, { via: "screen", capturedAt: Date.now() });
      } else {
        const blob = await captureScreen("still");
        await throwBlob(blob, `Screen capture ${new Date().toLocaleTimeString()}`, { via: "screen", capturedAt: Date.now() });
      }
    } catch (e) {
      recRef.current = null; setRecording(null); setBagRecording(null);
      if ((e as Error).name !== "NotAllowedError") toast(`Capture failed: ${(e as Error).message}`, "error");
    }
  }, []);

  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent<string | { id: string; view?: "rebuild" }>).detail;
      const { id, view: v } = typeof d === "string" ? { id: d, view: undefined } : d;
      setView("bag");
      if (v === "rebuild") { setOpenId(null); setRebuildId(id); } else { setRebuildId(null); setOpenId(id); }
    };
    const aiStart = (e: Event) => {
      let id = (e as CustomEvent<string>).detail;
      if (id === "last") id = getState().refs.find((r) => r.status === "ready" && r.kind !== "blend")?.id ?? "";
      if (id) startAiJob(id);
    };
    const aiCancel = (e: Event) => cancelAiJob((e as CustomEvent<string>).detail);
    window.addEventListener("bagpack:ai-start", aiStart);
    window.addEventListener("bagpack:ai-cancel", aiCancel);
    const toSettings = () => { setRebuildId(null); setOpenId(null); setView("settings"); };
    window.addEventListener("bagpack:open", open);
    window.addEventListener("bagpack:settings", toSettings);
    return () => {
      window.removeEventListener("bagpack:open", open); window.removeEventListener("bagpack:settings", toSettings);
      window.removeEventListener("bagpack:ai-start", aiStart); window.removeEventListener("bagpack:ai-cancel", aiCancel);
    };
  }, []);

  // ---- global hotkey Ctrl/Cmd+Shift+B: capture (desktop also registers it system-wide)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); capture(e.altKey ? "still" : "record"); }
      if (e.key === "/" && !(e.target as HTMLElement).closest("input,textarea")) { e.preventDefault(); document.getElementById("bag-search")?.focus(); }
      if (e.key === "Escape") { if (rebuildId) setRebuildId(null); else if (openId) setOpenId(null); }
    };
    const desktopCapture = () => capture("record");
    window.addEventListener("keydown", key);
    window.addEventListener("bagpack:capture", desktopCapture);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("bagpack:capture", desktopCapture); };
  }, [capture, openId, rebuildId]);

  const actions = { openFiles: () => fileRef.current?.click(), capture, openUrl: () => setUrlOpen(true) };

  return (
    <div className="min-h-dvh flex flex-col">
      <header className="sticky top-0 z-30 border-b border-line-soft bg-bg/85 backdrop-blur-xl">
        <div className="mx-auto max-w-[1500px] px-4 sm:px-6 h-14 flex items-center gap-3">
          <button onClick={() => { setView("bag"); setOpenId(null); }} className="flex items-center gap-2 shrink-0" aria-label="1GBagpack home">
            <span className="w-7 h-7 rounded-lg bg-accent grid place-items-center text-accent-ink font-bold text-[13px]">1G</span>
            <span className="font-semibold tracking-tight text-[15px] hidden sm:block">Bagpack</span>
          </button>
          <div className="relative flex-1 max-w-xl">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input id="bag-search" value={query} onChange={(e) => { setQuery(e.target.value); setView("bag"); }}
              placeholder='Search your bag — "glassy dark hero with spring motion"'
              className={cx(inputCls, "pl-9 pr-9 bg-surface border-line-soft")} />
            {query && <button aria-label="Clear search" onClick={() => setQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-ink"><X size={15} /></button>}
          </div>
          <nav className="hidden md:block">
            <Segmented value={view} onChange={(v) => { setView(v); setOpenId(null); }} options={[
              { value: "bag", label: "Bag" }, { value: "taste", label: "Taste" }, { value: "blend", label: "Blend" },
            ]} />
          </nav>
          <div className="flex items-center gap-1 ml-auto">
            <Button variant="primary" onClick={actions.openFiles} aria-label="Throw files"><FolderOpen size={15} /><span className="max-sm:hidden">Throw</span></Button>
            <Button aria-label="Throw a URL" onClick={actions.openUrl}><Link2 size={16} /></Button>
            <Button aria-label="Record screen (Ctrl+Shift+B)" title="Record up to 30s (Ctrl+Shift+B)" onClick={() => capture("record")}><Video size={16} /></Button>
            <Button aria-label="Settings" onClick={() => { setView("settings"); setOpenId(null); }} className={view === "settings" ? "text-ink bg-raised" : ""}><Cog size={16} /></Button>
          </div>
        </div>
        <div className="md:hidden px-4 pb-2">
          <Segmented size="sm" value={view} onChange={(v) => { setView(v); setOpenId(null); }} options={[
            { value: "bag", label: "Bag" }, { value: "taste", label: "Taste" }, { value: "blend", label: "Blend" }, { value: "settings", label: "Settings" },
          ]} />
        </div>
      </header>

      <input ref={fileRef} type="file" multiple accept="image/*,video/*" className="hidden" onChange={(e) => { if (e.target.files) throwFiles(e.target.files, "drop"); e.target.value = ""; }} />

      <main className="flex-1 mx-auto w-full max-w-[1500px] px-4 sm:px-6 py-5">
        {!ready ? <div className="text-muted text-sm py-20 text-center">Opening the bag…</div> : (
          <>
            {view === "bag" && <BagView query={query} onOpen={setOpenId} onRebuild={setRebuildId} actions={actions} />}
            {view === "taste" && <TasteView onOpen={setOpenId} />}
            {view === "blend" && <BlendView onRebuild={setRebuildId} />}
            {view === "settings" && <SettingsView />}
          </>
        )}
      </main>

      <AnimatePresence>
        {openId && <Inspector key={openId} id={openId} onClose={() => setOpenId(null)} onRebuild={(id) => setRebuildId(id)} onOpen={setOpenId} />}
      </AnimatePresence>
      <AnimatePresence>
        {rebuildId && <RebuildStudio key={rebuildId} id={rebuildId} onClose={() => setRebuildId(null)} />}
      </AnimatePresence>

      {/* On desktop the real bag floats above every app; the in-page one is for the web. */}
      {!isDesktop && <FloatingBag actions={actions} />}
      <HungryOverlay />
      <Toasts />
      <AnimatePresence>
        {recording && (
          <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} transition={spring}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 panel px-4 py-2.5 flex items-center gap-3">
            <span className="w-2.5 h-2.5 rounded-full bg-err animate-pulse" />
            <span className="mono text-[13px] tabular-nums">REC {recording.s.toFixed(1)}s / 30s</span>
            <Button size="sm" variant="soft" onClick={() => recording.stop.abort()}>Stop & throw</Button>
          </motion.div>
        )}
        {urlOpen && <UrlDialog onClose={() => setUrlOpen(false)} />}
      </AnimatePresence>
    </div>
  );
}

function UrlDialog({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState("");
  return (
    <motion.div className="fixed inset-0 z-50 bg-black/50 grid place-items-start pt-[18vh] px-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
      <motion.form initial={{ y: 12, scale: 0.98 }} animate={{ y: 0, scale: 1 }} transition={spring} onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); if (v.trim()) { throwUrl(v.trim()); onClose(); } }}
        className="panel w-full max-w-lg mx-auto p-4">
        <div className="text-[15px] font-medium mb-1">Throw a website</div>
        <p className="text-[12.5px] text-muted mb-3">The bag reads its live CSS — real colours, fonts, easings and scripts — not just pixels.</p>
        <div className="flex gap-2">
          <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="https://linear.app" className={inputCls} />
          <Button variant="primary" type="submit">Throw</Button>
        </div>
      </motion.form>
    </motion.div>
  );
}

function FloatingBag({ actions }: { actions: { openFiles: () => void; capture: (m: "still" | "record") => void; openUrl: () => void } }) {
  const s = useBag((s) => s);
  const st = mascotState(s);
  const [menu, setMenu] = useState(false);
  const [side, setSide] = useState<"right" | "left">("right");
  const [lean, setLean] = useState(0);
  const [small, setSmall] = useState(false);
  useEffect(() => { const m = matchMedia("(max-width: 640px)"); const f = () => setSmall(m.matches); f(); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  const ref = useRef<HTMLDivElement>(null);
  const [, force] = useState(0);
  useEffect(() => { if (s.flash) { const t = setTimeout(() => force((x) => x + 1), Math.max(0, s.flash.until - Date.now()) + 30); return () => clearTimeout(t); } }, [s.flash]);
  useEffect(() => {
    if (!s.hungry) { setLean(0); return; }
    const move = (e: DragEvent) => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      setLean(Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / 600)));
    };
    window.addEventListener("dragover", move);
    return () => window.removeEventListener("dragover", move);
  }, [s.hungry]);
  const chip = s.flash && s.flash.until > Date.now() ? s.flash.label : undefined;
  const items = [
    { icon: <FolderOpen size={16} />, label: "Throw files", run: actions.openFiles },
    { icon: <Camera size={16} />, label: "Capture screen", run: () => actions.capture("still") },
    { icon: <Video size={16} />, label: "Record 30s", run: () => actions.capture("record") },
    { icon: <Link2 size={16} />, label: "Throw URL", run: actions.openUrl },
    { icon: s.paused ? <Play size={16} /> : <Pause size={16} />, label: s.paused ? "Resume digest" : "Pause digest", run: () => setPaused(!s.paused) },
  ];
  return (
    <motion.div ref={ref} drag dragMomentum={false} dragSnapToOrigin onDragEnd={(_, i) => setSide(i.point.x < window.innerWidth / 2 ? "left" : "right")}
      className={cx("fixed bottom-5 z-40 cursor-grab active:cursor-grabbing", side === "right" ? "right-5" : "left-5")}
      onContextMenu={(e) => { e.preventDefault(); setMenu((m) => !m); }}>
      <AnimatePresence>
        {menu && items.map((it, i) => {
          const a = (side === "right" ? 180 : 0) + (side === "right" ? 1 : -1) * (-90 + (i * 90) / (items.length - 1)) * -1;
          const rad = (a * Math.PI) / 180, R = 92;
          return (
            <motion.button key={it.label} title={it.label} aria-label={it.label}
              initial={{ opacity: 0, x: 0, y: 0, scale: 0.4 }} animate={{ opacity: 1, x: Math.cos(rad) * R, y: Math.sin(rad) * R * -1 + 0, scale: 1 }} exit={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
              transition={{ ...spring, delay: i * 0.03 }}
              onClick={() => { setMenu(false); it.run(); }}
              className="absolute left-[30px] top-[30px] w-9 h-9 rounded-full panel grid place-items-center text-ink-2 hover:text-accent">
              {it.icon}
            </motion.button>
          );
        })}
      </AnimatePresence>
      <button onClick={() => setMenu((m) => !m)} aria-label="Bag menu (right-click)" className="block">
        <Mascot state={st} progress={s.current?.progress ?? 0} queue={s.queue.length} chip={chip} reduced={s.settings.reducedMotion} lean={lean} size={small ? 64 : 96} />
      </button>
      {s.current && <div className="mono absolute -bottom-4 right-0 text-[10px] text-muted whitespace-nowrap">{s.current.pass} · {(s.current.progress * 100).toFixed(0)}%</div>}
    </motion.div>
  );
}

function HungryOverlay() {
  const hungry = useBag((s) => s.hungry);
  return (
    <AnimatePresence>
      {hungry && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-30 pointer-events-none">
          <div className="absolute inset-3 rounded-3xl border-2 border-dashed border-accent/60 bg-accent/[0.04]" />
          <div className="absolute bottom-32 right-8 text-accent text-[14px] font-medium flex items-center gap-2"><Sparkles size={16} /> Drop it in the bag</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Toasts() {
  const t = useBag((s) => s.toast);
  const [show, setShow] = useState<typeof t>(null);
  useEffect(() => { if (!t) return; setShow(t); const h = setTimeout(() => setShow((c) => (c?.id === t.id ? null : c)), 4200); return () => clearTimeout(h); }, [t]);
  return (
    <div aria-live="polite" className="fixed top-16 left-1/2 -translate-x-1/2 z-[60] w-[min(92vw,520px)] pointer-events-none">
      <AnimatePresence>
        {show && (
          <motion.div key={show.id} initial={{ y: -10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -10, opacity: 0 }} transition={spring}
            className={cx("panel px-3.5 py-2.5 text-[13px] pointer-events-auto", show.tone === "error" && "border-err/40", show.tone === "ok" && "border-ok/40")}>
            {show.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

