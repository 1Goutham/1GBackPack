"use client";
import { Wand2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { addBlendRef, toast, useBag } from "@/lib/bag";
import { blend, DIMS, type Dim } from "@/lib/blend";
import { embed } from "@/lib/embed";
import { rasterToBlob, rasterToDataUrl } from "@/lib/media";
import { sceneFromGenome } from "@/lib/rebuild/loop";
import { renderScene } from "@/lib/rebuild/render";
import type { Reference } from "@/lib/types";
import { useObjectUrl } from "./BagView";
import { Button, cx, Empty } from "./ui";

type Weights = Record<Dim, number>;
const even = (): Weights => ({ layout: 50, colour: 50, type: 50, motion: 50, material: 50 });

export function BlendView({ onRebuild }: { onRebuild: (id: string) => void }) {
  const all = useBag((s) => s.refs);
  const refs = useMemo(() => all.filter((r) => r.genome && r.kind !== "blend"), [all]);
  const [picked, setPicked] = useState<{ id: string; w: Weights }[]>([]);

  const inputs = picked.map((p) => ({ ref: refs.find((r) => r.id === p.id)!, w: p.w })).filter((x) => x.ref);
  const result = useMemo(() => {
    if (inputs.length < 2) return null;
    try { return blend(inputs.map((i) => ({ genome: i.ref.genome!, name: i.ref.name, weights: i.w }))); } catch { return null; }
  }, [JSON.stringify(picked), refs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = useMemo(() => (result ? rasterToDataUrl(renderScene(sceneFromGenome(result), 720)) : null), [result]);

  const toggle = (id: string) => setPicked((p) => (p.some((x) => x.id === id) ? p.filter((x) => x.id !== id) : p.length >= 4 ? p : [...p, { id, w: even() }]));
  const setW = (id: string, d: Dim, v: number) => setPicked((p) => p.map((x) => (x.id === id ? { ...x, w: { ...x.w, [d]: v } } : x)));

  const save = async () => {
    if (!result) return;
    const thumb = await rasterToBlob(renderScene(sceneFromGenome(result), 520));
    const ref: Reference = {
      id: crypto.randomUUID(), hash: `blend:${Date.now()}`, kind: "blend", name: `Blend · ${inputs.map((i) => i.ref.name.split(" ")[0]).join(" × ")}`,
      status: "ready", progress: 1, mime: "application/json", width: 1440, height: Math.round(1440 / result.structure.aspect),
      provenance: { via: "blend", capturedAt: Date.now(), derivedFrom: inputs.map((i) => i.ref.id) },
      thumb, genome: result, embeddings: embed(result),
    };
    await addBlendRef(ref);
    toast("Blend saved to the bag.", "ok");
    onRebuild(ref.id);
  };

  if (refs.length < 2) return <Empty icon={<Wand2 size={28} />} title="Blend needs two references">Throw at least two references, then mix them: “70% layout from A, motion from B, palette from C”.</Empty>;

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-6">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight">Blend</h1>
        <p className="text-[13px] text-muted mb-4">Pick 2–4 references and weight each dimension. Layout comes from the heaviest source; palettes are transferred by role; curves, scale and radius are interpolated.</p>
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mb-5">
          {refs.slice(0, 40).map((r) => <Pick key={r.id} r={r} on={picked.some((p) => p.id === r.id)} n={picked.findIndex((p) => p.id === r.id)} onClick={() => toggle(r.id)} />)}
        </div>
        <div className="space-y-3">
          {inputs.map((i, k) => (
            <div key={i.ref.id} className="panel p-3">
              <div className="flex items-center gap-2 mb-2">
                <span className="mono text-[11px] w-5 h-5 rounded bg-accent text-accent-ink grid place-items-center">{"ABCD"[k]}</span>
                <span className="text-[13px] font-medium truncate">{i.ref.name}</span>
                <button aria-label="Remove" className="ml-auto text-muted hover:text-ink" onClick={() => toggle(i.ref.id)}><X size={14} /></button>
              </div>
              <div className="grid grid-cols-[80px_1fr_36px] gap-x-2 gap-y-1 items-center">
                {DIMS.map((d) => (
                  <label key={d} className="contents">
                    <span className="text-[12px] text-ink-2 capitalize">{d}</span>
                    <input type="range" min={0} max={100} value={i.w[d]} onChange={(e) => setW(i.ref.id, d, +e.target.value)} className="accent-[#ff8a3d]" />
                    <span className="mono text-[11px] text-muted text-right">{share(inputs, i.ref.id, d)}%</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="lg:sticky lg:top-20 self-start">
        <div className="panel overflow-hidden">
          <div className="checker" style={{ aspectRatio: result?.structure.aspect ?? 16 / 10 }}>
            {preview ? <img src={preview} alt="Blend preview" className="w-full h-full object-cover" /> : <div className="h-full grid place-items-center text-muted text-[13px]">Pick at least two references</div>}
          </div>
          {result && (
            <div className="p-4">
              <div className="text-[15px] font-medium">{result.lineage.family.value}</div>
              <p className="text-[12.5px] text-muted mt-1">{result.summary}</p>
              <div className="flex h-3 rounded-full overflow-hidden mt-3">{Object.values(result.colour.roles).filter(Boolean).map((h, i) => <span key={i} className="flex-1" style={{ background: h! }} />)}</div>
              <div className="mono text-[11.5px] text-muted mt-2">ease {result.motion?.curves[0]?.easing ?? "—"} · scale {result.type.scaleRatio.value} · radius {result.structure.radius.value}px</div>
              <Button variant="primary" className="mt-4" onClick={save}><Wand2 size={15} /> Save blend & rebuild</Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const share = (inputs: { ref: Reference; w: Weights }[], id: string, d: Dim) => {
  const tot = inputs.reduce((s, i) => s + i.w[d], 0) || 1;
  return Math.round(((inputs.find((i) => i.ref.id === id)?.w[d] ?? 0) / tot) * 100);
};

function Pick({ r, on, n, onClick }: { r: Reference; on: boolean; n: number; onClick: () => void }) {
  const url = useObjectUrl(r.thumb);
  return (
    <button onClick={onClick} className={cx("relative rounded-lg overflow-hidden border-2 aspect-[16/10] checker", on ? "border-accent" : "border-transparent opacity-80 hover:opacity-100")} title={r.name}>
      {url && <img src={url} alt={r.name} className="w-full h-full object-cover" />}
      {on && <span className="mono absolute top-1 left-1 text-[11px] w-5 h-5 rounded bg-accent text-accent-ink grid place-items-center">{"ABCD"[n]}</span>}
    </button>
  );
}
