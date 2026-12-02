"use client";
import { motion } from "framer-motion";
import { AlertTriangle, Camera, FolderOpen, Globe, Link2, RefreshCw, Video, Wand2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { redigest, throwBlob, useBag } from "@/lib/bag";
import { colourName, hexToOklch } from "@/lib/color";
import { search } from "@/lib/search";
import type { Reference } from "@/lib/types";
import { Mascot } from "./Mascot";
import { Button, Conf, cx, Segmented, spring } from "./ui";

type Group = "time" | "technique" | "style" | "colour";

export function useObjectUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) { setUrl(undefined); return; }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

const hueFamily = (r: Reference) => {
  const g = r.genome!;
  const [, C] = hexToOklch(g.colour.roles.accent);
  const name = C < 0.04 ? "neutral" : colourName(g.colour.roles.accent).split(" ").pop()!;
  return `${g.colour.mood.dark ? "Dark" : "Light"} · ${name}`;
};

export function BagView({ query, onOpen, onRebuild, actions }: {
  query: string; onOpen: (id: string) => void; onRebuild: (id: string) => void;
  actions: { openFiles: () => void; capture: (m: "still" | "record") => void; openUrl: () => void };
}) {
  const refs = useBag((s) => s.refs);
  const [group, setGroup] = useState<Group>("time");

  const results = useMemo(() => (query.trim() ? search(refs, query) : null), [refs, query]);

  const groups = useMemo(() => {
    const list = results ? results.map((r) => r.ref) : refs;
    if (results || group === "time") {
      if (results) return [{ key: `${results.length} match${results.length === 1 ? "" : "es"} for “${query}”`, items: list }];
      const today = new Date().toDateString();
      const m = new Map<string, Reference[]>();
      for (const r of list) {
        const d = new Date(r.provenance.capturedAt);
        const k = d.toDateString() === today ? "Today" : d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
        m.set(k, [...(m.get(k) ?? []), r]);
      }
      return [...m.entries()].map(([key, items]) => ({ key, items }));
    }
    const m = new Map<string, Reference[]>();
    const pending: Reference[] = [];
    for (const r of list) {
      if (!r.genome) { pending.push(r); continue; }
      const keys = group === "technique" ? r.genome.techniques.filter((t) => t !== r.genome!.lineage.family.value).slice(0, 3)
        : group === "style" ? [r.genome.lineage.family.value] : [hueFamily(r)];
      for (const k of keys.length ? keys : ["uncategorised"]) m.set(k, [...(m.get(k) ?? []), r]);
    }
    const out = [...m.entries()].sort((a, b) => b[1].length - a[1].length).map(([key, items]) => ({ key, items }));
    if (pending.length) out.unshift({ key: "Digesting", items: pending });
    return out;
  }, [refs, results, group, query]);

  if (!refs.length) return <EmptyBag actions={actions} />;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">Your bag</h1>
          <p className="text-[12.5px] text-muted">{refs.length} reference{refs.length === 1 ? "" : "s"} · {refs.filter((r) => r.status === "ready").length} digested · everything stays on this device</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[12px] text-muted hidden sm:inline">Group by</span>
          <Segmented size="sm" value={group} onChange={setGroup} options={[
            { value: "technique", label: "Technique" }, { value: "style", label: "Style" }, { value: "colour", label: "Colour" }, { value: "time", label: "Time" },
          ]} />
        </div>
      </div>
      {results && !results.length && <div className="text-muted text-sm py-10 text-center">Nothing in the bag matches that yet. Try a technique (“spring”, “glass”), a style (“swiss”) or a colour (“navy”).</div>}
      {groups.map((g) => (
        <section key={g.key} className="mb-8">
          <h2 className="text-[12px] uppercase tracking-[0.08em] text-muted mb-3 flex items-center gap-2">{g.key}<span className="mono text-[11px] normal-case tracking-normal">{g.items.length}</span></h2>
          <div className="masonry columns-1 min-[520px]:columns-2 lg:columns-3 2xl:columns-4">
            {g.items.map((r) => <Card key={`${g.key}-${r.id}`} r={r} why={results?.find((x) => x.ref.id === r.id)?.why} onOpen={onOpen} onRebuild={onRebuild} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

function Card({ r, why, onOpen, onRebuild }: { r: Reference; why?: string[]; onOpen: (id: string) => void; onRebuild: (id: string) => void }) {
  const url = useObjectUrl(r.thumb);
  const g = r.genome;
  const aspect = g ? g.structure.aspect : r.width && r.height ? r.width / r.height : 16 /10;
  return (
    <motion.article layout transition={spring} className="panel overflow-hidden group">
      <button onClick={() => (r.status === "ready" ? onOpen(r.id) : undefined)} className="block w-full text-left" aria-label={`Open ${r.name}`}>
        <div className="relative checker" style={{ aspectRatio: Math.max(0.5, Math.min(2.4, aspect)) }}>
          {url && <img src={url} alt="" className="absolute inset-0 w-full h-full object-cover" draggable={false} />}
          {r.status !== "ready" && (
            <div className="absolute inset-0 bg-bg/70 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 p-4">
              {r.status === "failed" ? (
                <>
                  <AlertTriangle className="text-err" size={20} />
                  <div className="text-[12px] text-ink-2 text-center line-clamp-3">{r.error}</div>
                  <Button size="sm" variant="soft" onClick={(e) => { e.stopPropagation(); redigest(r.id); }}><RefreshCw size={13} /> Retry</Button>
                </>
              ) : (
                <>
                  <div className="mono text-[11px] text-muted">{r.status === "queued" ? "queued" : r.passLabel}</div>
                  <div className="w-2/3 h-1 rounded-full bg-line overflow-hidden"><div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${(r.progress * 100).toFixed(0)}%` }} /></div>
                </>
              )}
            </div>
          )}
          <span className="absolute top-2 left-2 flex gap-1">
            {r.kind === "video" && <Tag><Video size={11} /> {g?.motion ? `${(g.motion.durationMs / 1000).toFixed(1)}s` : "video"}</Tag>}
            {r.kind === "url" && <Tag><Globe size={11} /> live CSS</Tag>}
            {r.kind === "blend" && <Tag><Wand2 size={11} /> blend</Tag>}
          </span>
          {r.rebuilds?.some((b) => b.passed) && <span className="absolute top-2 right-2"><Tag className="text-ok">✓ {Math.max(...r.rebuilds.map((b) => b.score)).toFixed(2)}</Tag></span>}
        </div>
      </button>
      <div className="p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-medium truncate" title={r.name}>{r.name}</div>
            {g && <div className="flex items-center gap-1.5 mt-0.5"><span className="text-[12px] text-ink-2 truncate">{g.lineage.family.value}</span><Conf value={g.lineage.family.confidence} source={g.lineage.family.source} /></div>}
          </div>
          {g && <Button size="sm" variant="soft" className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => onRebuild(r.id)}>Rebuild</Button>}
        </div>
        {g && (
          <>
            <div className="flex h-2.5 rounded-full overflow-hidden mt-2.5">
              {g.colour.palette.slice(0, 8).map((s) => <span key={s.hex} style={{ background: s.hex, flex: Math.max(0.06, s.weight) }} title={`${s.name} ${s.hex}`} />)}
            </div>
            <div className="flex flex-wrap gap-1 mt-2.5">
              {(why?.length ? why : g.techniques.filter((t) => t !== g.lineage.family.value).slice(0, 4)).map((t) => <span key={t} className={cx("text-[11px] rounded-md px-1.5 py-0.5", why?.length ? "bg-accent/15 text-accent-2" : "bg-raised text-muted")}>{t}</span>)}
            </div>
          </>
        )}
      </div>
    </motion.article>
  );
}

function Tag({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cx("mono inline-flex items-center gap-1 rounded-md bg-bg/80 backdrop-blur px-1.5 py-0.5 text-[10.5px] text-ink-2", className)}>{children}</span>;
}

const DEMOS = [
  { file: "dark-saas.png", name: "Dark SaaS hero (demo)" },
  { file: "swiss.png", name: "Swiss poster grid (demo)" },
  { file: "brutal.png", name: "Neo-brutalist zine (demo)" },
  { file: "motion-demo.webm", name: "Staggered card reveal (demo reel)" },
];

function EmptyBag({ actions }: { actions: { openFiles: () => void; capture: (m: "still" | "record") => void; openUrl: () => void } }) {
  const [loading, setLoading] = useState(false);
  const loadDemos = async () => {
    setLoading(true);
    for (const d of DEMOS) {
      try {
        const res = await fetch(`demo/${d.file}`.replace(/^/, location.pathname.endsWith("/") ? "" : "/"));
        if (!res.ok) continue;
        const blob = await res.blob();
        await throwBlob(blob, d.name, { via: "import", capturedAt: Date.now(), author: "1GBagpack demo" });
      } catch { /* optional */ }
    }
    setLoading(false);
  };
  return (
    <div className="grid lg:grid-cols-[1.1fr_1fr] gap-8 items-center py-6 lg:py-14">
      <div>
        <div className="mono text-[11.5px] text-accent mb-3">design-intelligence engine · local · $0</div>
        <h1 className="text-[34px] sm:text-[46px] leading-[1.02] font-semibold tracking-[-0.02em] max-w-[14ch]">Throw it in the bag. Get the recipe back.</h1>
        <p className="text-ink-2 text-[15px] mt-4 max-w-[52ch]">Drop any screenshot, reel or URL. 1GBagpack measures its <b className="text-ink">Design Genome</b> — palette in OKLCH, grid and spacing, type scale, materials, fitted motion curves and the likely stack — then rebuilds it as tokens and code, renders the rebuild, and scores it against the source until it passes.</p>
        <div className="flex flex-wrap gap-2 mt-6">
          <Button variant="primary" onClick={actions.openFiles}><FolderOpen size={15} /> Throw files</Button>
          <Button variant="soft" onClick={actions.openUrl}><Link2 size={15} /> Throw a URL</Button>
          <Button variant="soft" onClick={() => actions.capture("record")}><Video size={15} /> Record a reel</Button>
          <Button variant="soft" onClick={() => actions.capture("still")}><Camera size={15} /> Capture screen</Button>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3 text-[12.5px] text-muted">
          <span>…or paste anywhere (Ctrl+V), drag onto this window, or press <kbd className="mono raised rounded px-1">Ctrl</kbd>+<kbd className="mono raised rounded px-1">Shift</kbd>+<kbd className="mono raised rounded px-1">B</kbd>.</span>
          <Button size="sm" onClick={loadDemos} disabled={loading}>{loading ? "Throwing demos…" : "Try 4 demo references →"}</Button>
        </div>
      </div>
      <div className="panel p-6 sm:p-8 flex flex-col items-center gap-5">
        <div className="scale-[1.6] my-10"><Mascot state="idle" /></div>
        <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full text-center">
          {[["Throw", "drag, paste, record"], ["Digest", "7 passes, local"], ["Unpack", "search by technique"], ["Rebuild", "verified ≥ 0.85"]].map(([t, d], i) => (
            <li key={t} className="raised rounded-xl p-2.5">
              <div className="mono text-[10px] text-accent">0{i + 1}</div>
              <div className="text-[13px] font-medium">{t}</div>
              <div className="text-[11px] text-muted">{d}</div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
