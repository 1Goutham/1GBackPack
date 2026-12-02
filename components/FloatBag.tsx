"use client";
// The desktop floating bag: a 150px always-on-top window that swallows drops from any app.
import { useEffect, useState } from "react";
import type { DesktopBridge, MascotMsg } from "@/lib/desktop";
import type { MascotState } from "@/lib/bag";
import { Mascot } from "./Mascot";

export default function FloatBag() {
  const [m, setM] = useState<MascotMsg>({ state: "idle", progress: 0, queue: 0, reduced: false });
  const [hungry, setHungry] = useState(false);
  const [gulp, setGulp] = useState(false);
  const bridge = typeof window !== "undefined" ? (window as unknown as { bagpack?: DesktopBridge }).bagpack : undefined;

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    document.body.style.backgroundImage = "none";
    bridge?.onMascot?.(setM);
  }, [bridge]);

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setHungry(false);
    setGulp(true); setTimeout(() => setGulp(false), 700);
    for (const f of [...e.dataTransfer.files]) {
      bridge?.floatThrow?.({ data: await f.arrayBuffer(), mime: f.type, name: f.name, via: "drop" });
    }
    const uri = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    if (!e.dataTransfer.files.length && uri && /^https?:\/\//.test(uri)) {
      // URLs dragged from a browser: hand over as a tiny text file the main window re-routes.
      bridge?.floatThrow?.({ data: new TextEncoder().encode(uri).buffer as ArrayBuffer, mime: "text/uri-list", name: uri, via: "drop", sourceUrl: uri });
    }
  };

  const state = (gulp ? "gulp" : hungry ? "hungry" : m.state) as MascotState;
  return (
    <div className="w-screen h-screen flex flex-col items-center justify-end select-none overflow-hidden" style={{ background: "transparent" }}
      onDragOver={(e) => { e.preventDefault(); setHungry(true); }} onDragLeave={() => setHungry(false)} onDrop={onDrop}
      onContextMenu={(e) => { e.preventDefault(); bridge?.floatMenu?.(); }}>
      <div className="w-16 h-3 rounded-full bg-white/10 mb-1 cursor-move" style={{ WebkitAppRegion: "drag" } as React.CSSProperties} title="Drag to move" />
      <button onDoubleClick={() => bridge?.floatOpen?.()} title="Drop anything here · double-click to open · right-click for menu" className="pb-3">
        <Mascot state={state} progress={m.progress} queue={m.queue} chip={m.chip} reduced={m.reduced} chipAlign="center" />
      </button>
    </div>
  );
}
