"use client";
import { Download, Map as MapIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useBag } from "@/lib/bag";
import { fullVector, project2d } from "@/lib/embed";
import { download } from "@/lib/exporter";
import { tasteMd, tasteProfile } from "@/lib/taste";
import type { Reference } from "@/lib/types";
import { useObjectUrl } from "./BagView";
import { CurvePlot } from "./Inspector";
import { Button, Code, Empty, Meter } from "./ui";

const FAMILY_COLOURS = ["#ff8a3d", "#86a9ff", "#7fd7a2", "#f3c453", "#ff7066", "#c79bff", "#5ad1d6", "#ffb07a", "#a3e05a", "#ff9ad5"];

export function TasteView({ onOpen }: { onOpen: (id: string) => void }) {
  const all = useBag((s) => s.refs);
  const refs = useMemo(() => all.filter((r) => r.genome), [all]);
  const profile = useMemo(() => tasteProfile(refs), [refs]);
  if (!refs.length || !profile) return <Empty icon={<MapIcon size={28} />} title="Your taste map is empty">Throw a few references. The map clusters them by style, palette, layout and motion, and taste.md learns what you keep, rebuild and reject.</Empty>;
  const md = tasteMd(profile);
  return (
    <div className="grid xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-6">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight">Taste Map</h1>
        <p className="text-[13px] text-muted mb-3">A 2D projection (PCA) of every reference across style, palette, layout and motion embeddings. Scroll to zoom, drag to pan; older references are fainter.</p>
        <TasteMap refs={refs} onOpen={onOpen} />
      </div>
      <div className="space-y-4">
        <div className="panel p-4">
          <div className="text-[11.5px] uppercase tracking-[0.08em] text-muted mb-1">Your taste, in one line</div>
          <p className="text-[15px] leading-snug">{profile.summary}</p>
          <div className="mt-4 space-y-1.5">{profile.families.map((f) => <Meter key={f.name} label={f.name} value={f.share} />)}</div>
          {profile.motion && (
            <div className="flex items-center gap-3 mt-4">
              <CurvePlot bezier={profile.motion.bezier} size={84} />
              <div className="text-[12.5px]"><div className="text-ink">{profile.motion.character}</div><div className="mono text-[11px] text-muted">cubic-bezier({profile.motion.bezier.join(", ")}) · {profile.motion.duration}ms</div></div>
            </div>
          )}
          {profile.drift.length > 0 && <div className="mt-3 text-[12.5px] text-info">{profile.drift.join(" ")}</div>}
          <p className="text-[11.5px] text-muted mt-3">Learned from {profile.count} references. Rebuilds that pass and 👍 weigh more; 👎 teaches what to avoid.</p>
        </div>
        <div>
          <div className="flex justify-end mb-2"><Button size="sm" variant="primary" onClick={() => download("taste.md", md)}><Download size={13} /> Export taste.md</Button></div>
          <Code code={md} name="taste.md" lang="markdown" />
        </div>
      </div>
    </div>
  );
}

function TasteMap({ refs, onOpen }: { refs: Reference[]; onOpen: (id: string) => void }) {
  const pts = useMemo(() => {
    const vs = refs.map(fullVector);
    const p = project2d(vs);
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const nx = (v: number) => (x1 - x0 < 1e-6 ? 0.5 : 0.08 + ((v - x0) / (x1 - x0)) * 0.84);
    const ny = (v: number) => (y1 - y0 < 1e-6 ? 0.5 : 0.08 + ((v - y0) / (y1 - y0)) * 0.84);
    const times = refs.map((r) => r.provenance.capturedAt);
    const t0 = Math.min(...times), t1 = Math.max(...times);
    return refs.map((r, i) => ({ r, x: nx(p[i][0]), y: ny(p[i][1]), age: t1 > t0 ? (r.provenance.capturedAt - t0) / (t1 - t0) : 1 }));
  }, [refs]);
  const families = [...new Set(refs.map((r) => r.genome!.lineage.family.value))];
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  // cluster centroids per family
  const centroids = families.map((f) => {
    const ps = pts.filter((p) => p.r.genome!.lineage.family.value === f);
    return { f, x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length, n: ps.length };
  });
  return (
    <div className="panel relative overflow-hidden h-[62vh] min-h-[380px] touch-none"
      onWheel={(e) => { const k = Math.max(0.6, Math.min(5, view.k * (e.deltaY < 0 ? 1.12 : 0.89))); setView((v) => ({ ...v, k })); }}
      onPointerDown={(e) => { drag.current = { x: e.clientX - view.x, y: e.clientY - view.y }; }}
      onPointerMove={(e) => { if (drag.current && e.buttons === 1) setView((v) => ({ ...v, x: e.clientX - drag.current!.x, y: e.clientY - drag.current!.y })); }}
      onPointerUp={() => (drag.current = null)}>
      <div className="absolute inset-0 origin-center" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        {centroids.map((c, i) => (
          <div key={c.f} className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full pointer-events-none" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: 120 + c.n * 30, height: 120 + c.n * 30, background: `radial-gradient(closest-side, ${FAMILY_COLOURS[i % FAMILY_COLOURS.length]}22, transparent)` }} />
        ))}
        {centroids.map((c, i) => (
          <div key={c.f + "l"} className="absolute -translate-x-1/2 text-[11px] font-medium pointer-events-none whitespace-nowrap" style={{ left: `${c.x * 100}%`, top: `calc(${c.y * 100}% - ${(120 + c.n * 30) / 2 + 2}px)`, color: FAMILY_COLOURS[i % FAMILY_COLOURS.length] }}>{c.f}</div>
        ))}
        {pts.map((p) => <Dot key={p.r.id} p={p} colour={FAMILY_COLOURS[families.indexOf(p.r.genome!.lineage.family.value) % FAMILY_COLOURS.length]} k={view.k} onOpen={onOpen} />)}
      </div>
      <div className="absolute bottom-2 left-2 flex gap-1">
        <Button size="sm" variant="soft" onClick={() => setView({ k: 1, x: 0, y: 0 })}>Reset</Button>
      </div>
    </div>
  );
}

function Dot({ p, colour, k, onOpen }: { p: { r: Reference; x: number; y: number; age: number }; colour: string; k: number; onOpen: (id: string) => void }) {
  const url = useObjectUrl(p.r.thumb);
  const size = 56 / Math.sqrt(k);
  return (
    <button onClick={() => onOpen(p.r.id)} title={`${p.r.name} — ${p.r.genome!.lineage.family.value}`}
      className="absolute -translate-x-1/2 -translate-y-1/2 rounded-lg overflow-hidden border-2 hover:z-10 hover:scale-125 transition-transform"
      style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: size * 1.5, height: size, borderColor: colour, opacity: 0.45 + 0.55 * p.age }}>
      {url && <img src={url} alt="" className="w-full h-full object-cover" draggable={false} />}
    </button>
  );
}
