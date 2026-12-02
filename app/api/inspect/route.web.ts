// URL inspector (web build only — the desktop app does this in Electron with a real browser).
// Fetches the page, its stylesheets and preview image server-side (no CORS), then extracts
// tokens, fonts, easings and stack fingerprints from the live markup and CSS.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { analyseMarkup } from "@/lib/perception/dom";

export const runtime = "nodejs";
export const maxDuration = 30;

const UA = "Mozilla/5.0 (compatible; 1GBagpack/0.1; +design-reference-inspector)";
const MAX_HTML = 2_000_000, MAX_CSS = 600_000, MAX_IMG = 4_000_000;

function privateAddress(ip: string) {
  if (ip.includes(":")) return /^(::1|fc|fd|fe80|::ffff:(127|10|192\.168|169\.254))/i.test(ip) || ip === "::";
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** Refuse anything that resolves to a private/loopback address (SSRF guard), on every hop. */
async function safeFetch(url: string, max: number, accept: string, hops = 0): Promise<{ buf: Buffer; type: string; finalUrl: string }> {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error("only http(s) URLs");
  const addrs = isIP(u.hostname) ? [{ address: u.hostname }] : await lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => privateAddress(a.address))) throw new Error("that host is not reachable from here");
  const res = await fetch(u, { redirect: "manual", headers: { "user-agent": UA, accept }, signal: AbortSignal.timeout(9000) });
  if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
    if (hops > 4) throw new Error("too many redirects");
    return safeFetch(new URL(res.headers.get("location")!, u).toString(), max, accept, hops + 1);
  }
  if (!res.ok) throw new Error(`site answered ${res.status}`);
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel(); break; }
    chunks.push(value);
  }
  return { buf: Buffer.concat(chunks), type: res.headers.get("content-type") ?? "", finalUrl: u.toString() };
}

export async function GET(req: Request) {
  const url = new URL(req.url).searchParams.get("url");
  if (!url) return Response.json({ error: "missing ?url=" }, { status: 400 });
  try {
    const page = await safeFetch(url, MAX_HTML, "text/html,*/*");
    const html = page.buf.toString("utf8");
    const base = page.finalUrl;
    const inline = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
    const styleAttrs = [...html.matchAll(/style="([^"]+)"/gi)].map((m) => `x{${m[1]}}`).slice(0, 400).join("\n");
    const links = [...html.matchAll(/<link[^>]+rel=["']?stylesheet["']?[^>]*>/gi)]
      .map((m) => m[0].match(/href=["']([^"']+)/i)?.[1]).filter((h): h is string => !!h).slice(0, 6);
    const sheets = await Promise.all(links.map((h) => safeFetch(new URL(h, base).toString(), MAX_CSS, "text/css").then((r) => r.buf.toString("utf8")).catch(() => "")));
    const css = [inline, styleAttrs, ...sheets].join("\n");
    const dom = analyseMarkup(base, html, css);

    let image: string | undefined, imageType: string | undefined;
    if (dom.ogImage) {
      try {
        const img = await safeFetch(dom.ogImage, MAX_IMG, "image/*");
        if (img.type.startsWith("image/") && img.buf.length < MAX_IMG) { image = img.buf.toString("base64"); imageType = img.type.split(";")[0]; }
      } catch { /* preview image optional */ }
    }
    return Response.json({ dom, image, imageType }, { headers: { "cache-control": "s-maxage=3600" } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 422 });
  }
}
