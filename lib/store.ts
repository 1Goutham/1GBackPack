"use client";
// Local-first storage: IndexedDB. References + content-addressed media blobs (by SHA-256).
import { openDB, type IDBPDatabase } from "idb";
import { DEFAULT_SETTINGS, type Reference, type Settings } from "./types";

interface Schema {
  refs: { key: string; value: Reference };
  media: { key: string; value: { hash: string; blob: Blob; mime: string } };
  kv: { key: string; value: unknown };
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null;
export function db() {
  if (!dbp)
    dbp = openDB<Schema>("1gbagpack", 1, {
      upgrade(d) {
        d.createObjectStore("refs", { keyPath: "id" });
        d.createObjectStore("media", { keyPath: "hash" });
        d.createObjectStore("kv");
      },
    });
  return dbp;
}

export const putRef = async (r: Reference) => (await db()).put("refs", r);
export const getRef = async (id: string) => (await db()).get("refs", id);
export const allRefs = async () => (await (await db()).getAll("refs")).sort((a, b) => b.provenance.capturedAt - a.provenance.capturedAt);
export const deleteRef = async (id: string) => {
  const d = await db();
  const r = await d.get("refs", id);
  await d.delete("refs", id);
  if (r) {
    const still = (await d.getAll("refs")).some((o) => o.hash === r.hash);
    if (!still) await d.delete("media", r.hash);
  }
};
export const putMedia = async (hash: string, blob: Blob, mime: string) => {
  const d = await db();
  if (!(await d.get("media", hash))) await d.put("media", { hash, blob, mime });
};
export const getMedia = async (hash: string) => (await db()).get("media", hash);
export const findByHash = async (hash: string) => (await (await db()).getAll("refs")).find((r) => r.hash === hash);

export async function loadSettings(): Promise<Settings> {
  const s = (await (await db()).get("kv", "settings")) as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(s ?? {}) };
}
export const saveSettings = async (s: Settings) => (await db()).put("kv", s, "settings");
export const kvGet = async <T,>(k: string) => (await (await db()).get("kv", k)) as T | undefined;
export const kvSet = async (k: string, v: unknown) => (await db()).put("kv", v, k);
