"use client";
import JSZip from "jszip";
import { getState, snapshot, toast } from "./bag";
import * as store from "./store";
import type { Reference } from "./types";

export function download(name: string, data: Blob | string, type = "text/plain") {
  const blob = typeof data === "string" ? new Blob([data], { type }) : data;
  const d = (window as unknown as { bagpack?: { saveFile?: (n: string, d: string | ArrayBuffer) => Promise<string | null> } }).bagpack;
  if (d?.saveFile) {
    blob.arrayBuffer().then((buf) => d.saveFile!(name, buf)).then((p) => p && toast(`Saved ${p}`, "ok"));
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Export the bag as a zip. Media is included only if the owner opts in (sharing ethics). */
export async function exportBag(includeMedia: boolean) {
  const zip = new JSZip();
  const refs = getState().refs;
  zip.file("bag.json", JSON.stringify(snapshot(), null, 2));
  const meta = refs.map(({ thumb: _t, ...r }) => r);
  zip.file("references.json", JSON.stringify(meta));
  for (const r of refs) if (r.thumb) zip.file(`thumbs/${r.id}.webp`, r.thumb);
  if (includeMedia) {
    const seen = new Set<string>();
    for (const r of refs) {
      const hash = r.kind === "url" ? r.tags?.find((t) => t.startsWith("media:"))?.slice(6) : r.hash;
      if (!hash || seen.has(hash)) continue;
      seen.add(hash);
      const m = await store.getMedia(hash);
      if (m) zip.file(`media/${hash}`, m.blob, { binary: true });
    }
  }
  zip.file("README.md", `# 1GBagpack export\n\n- bag.json — agent snapshot (genomes, compiled recreate.md + tokens). Point the MCP server at it: \`BAGPACK_FILE=bag.json npm run mcp\`\n- references.json — full metadata\n- thumbs/ — previews\n${includeMedia ? "- media/ — original media, content-addressed by SHA-256\n" : "- media not included (owner did not opt in)\n"}\nProvenance is kept for every item. Rebuilds are studies; credit the originals.\n`);
  const blob = await zip.generateAsync({ type: "blob" });
  download(`1gbagpack-${new Date().toISOString().slice(0, 10)}.zip`, blob);
}

export async function importBag(file: File) {
  const zip = await JSZip.loadAsync(file);
  const metaFile = zip.file("references.json");
  if (!metaFile) throw new Error("Not a 1GBagpack export (references.json missing).");
  const refs = JSON.parse(await metaFile.async("string")) as Reference[];
  let added = 0;
  for (const r of refs) {
    if (await store.getRef(r.id)) continue;
    const thumb = zip.file(`thumbs/${r.id}.webp`);
    if (thumb) r.thumb = new Blob([await thumb.async("arraybuffer")], { type: "image/webp" });
    const hash = r.kind === "url" ? r.tags?.find((t) => t.startsWith("media:"))?.slice(6) : r.hash;
    const media = hash ? zip.file(`media/${hash}`) : null;
    if (media && hash) await store.putMedia(hash, new Blob([await media.async("arraybuffer")], { type: r.mime }), r.mime);
    r.provenance = { ...r.provenance, via: r.provenance.via ?? "import" };
    await store.putRef(r);
    added++;
  }
  return added;
}
