"use client";
// Browser-only media helpers: decode images, sample video frames, hash, thumbnails.
import type { Frame } from "./perception/motion";
import type { Raster } from "./perception/raster";

export async function sha256(buf: ArrayBuffer) {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}

export async function decodeImage(blob: Blob, maxW = 1440): Promise<{ raster: Raster; width: number; height: number }> {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxW / bmp.width);
  const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
  const c = canvas(w, h);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  const width = bmp.width, height = bmp.height;
  bmp.close();
  return { raster: { w, h, data: ctx.getImageData(0, 0, w, h).data }, width, height };
}

export function rasterToBlob(r: Raster, type = "image/webp", quality = 0.86): Promise<Blob> {
  const c = canvas(r.w, r.h);
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("encode failed"))), type, quality));
}

export function rasterToDataUrl(r: Raster) {
  const c = canvas(r.w, r.h);
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0);
  return c.toDataURL("image/png");
}

export async function thumbnail(blob: Blob, maxW = 520) {
  const { raster } = await decodeImage(blob, maxW);
  return rasterToBlob(raster);
}

function seek(v: HTMLVideoElement, t: number) {
  return new Promise<void>((res) => {
    const done = () => { v.removeEventListener("seeked", done); res(); };
    v.addEventListener("seeked", done);
    v.currentTime = t;
  });
}

/**
 * Sample a video: a poster still at full-ish resolution plus small frames for motion.
 * Sampling rate adapts to length (24 fps ≤ 10 s, 15 fps ≤ 20 s, else 10 fps), capped at 30 s.
 */
export async function sampleVideo(blob: Blob, onProgress?: (f: number) => void): Promise<{ poster: Raster; frames: Frame[]; durationMs: number; width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
  await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error("Could not decode this video in the browser.")); });
  const dur = Math.min(30, isFinite(v.duration) ? v.duration : 30);
  const fps = dur <= 10 ? 24 : dur <= 20 ? 15 : 10;
  const n = Math.max(3, Math.floor(dur * fps));
  const fw = 112, fh = Math.max(1, Math.round((v.videoHeight / v.videoWidth) * fw));
  const c = canvas(fw, fh), ctx = c.getContext("2d", { willReadFrequently: true })!;
  const frames: Frame[] = [];
  let poster: Raster | null = null;
  // Poster = the settled final state (most UI reels end on the finished layout).
  const posterAt = Math.max(0, dur - 0.15);
  for (let i = 0; i < n; i++) {
    const t = (i / fps);
    await seek(v, t);
    ctx.drawImage(v, 0, 0, fw, fh);
    frames.push({ t: t * 1000, r: { w: fw, h: fh, data: ctx.getImageData(0, 0, fw, fh).data } });
    if (!poster && (t >= posterAt || i === n - 1)) {
      const pw = Math.min(1440, v.videoWidth), ph = Math.round((v.videoHeight / v.videoWidth) * pw);
      const pc = canvas(pw, ph), px = pc.getContext("2d", { willReadFrequently: true })!;
      px.drawImage(v, 0, 0, pw, ph);
      poster = { w: pw, h: ph, data: px.getImageData(0, 0, pw, ph).data };
    }
    if (i % 8 === 0) onProgress?.(i / n);
  }
  URL.revokeObjectURL(url);
  return { poster: poster!, frames, durationMs: dur * 1000, width: v.videoWidth, height: v.videoHeight };
}

/** Screen capture: up to `seconds` of the chosen screen/window as WebM, or a single still. */
export async function captureScreen(mode: "still" | "record", seconds = 30, onTick?: (s: number) => void, stopSignal?: AbortSignal): Promise<Blob> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
  try {
    if (mode === "still") {
      const v = document.createElement("video");
      v.srcObject = stream; v.muted = true;
      await v.play();
      await new Promise((r) => setTimeout(r, 250));
      const c = canvas(v.videoWidth, v.videoHeight);
      c.getContext("2d")!.drawImage(v, 0, 0);
      return await new Promise<Blob>((res) => c.toBlob((b) => res(b!), "image/png"));
    }
    const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise<void>((r) => (rec.onstop = () => r()));
    rec.start(250);
    const started = Date.now();
    await new Promise<void>((res) => {
      const t = setInterval(() => {
        const s = (Date.now() - started) / 1000;
        onTick?.(s);
        if (s >= seconds || stopSignal?.aborted || stream.getVideoTracks()[0].readyState === "ended") { clearInterval(t); res(); }
      }, 200);
    });
    rec.stop();
    await done;
    return new Blob(chunks, { type: "video/webm" });
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

/** Blur text-like and skin-like regions before anything leaves the device (privacy). */
export async function privacyBlur(blob: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const w = Math.min(1024, bmp.width), h = Math.round((bmp.height / bmp.width) * w);
  const c = canvas(w, h), ctx = c.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const blurred = canvas(w, h), bx = blurred.getContext("2d")!;
  bx.filter = "blur(6px)";
  bx.drawImage(bmp, 0, 0, w, h);
  const bimg = bx.getImageData(0, 0, w, h);
  // Text: high local contrast at small scale. Skin: Kovac RGB rule. Copy blurred pixels there.
  const cell = 8;
  for (let cy = 0; cy < h; cy += cell)
    for (let cx = 0; cx < w; cx += cell) {
      let mn = 255, mx = 0, skin = 0, n = 0;
      for (let y = cy; y < Math.min(h, cy + cell); y++)
        for (let x = cx; x < Math.min(w, cx + cell); x++) {
          const p = (y * w + x) * 4, r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
          const l = (r + g + b) / 3; mn = Math.min(mn, l); mx = Math.max(mx, l); n++;
          if (r > 95 && g > 40 && b > 20 && r > g && r > b && r - Math.min(g, b) > 15 && Math.abs(r - g) > 15) skin++;
        }
      if (mx - mn > 90 || skin / n > 0.5)
        for (let y = cy; y < Math.min(h, cy + cell); y++)
          for (let x = cx; x < Math.min(w, cx + cell); x++) {
            const p = (y * w + x) * 4;
            img.data[p] = bimg.data[p]; img.data[p + 1] = bimg.data[p + 1]; img.data[p + 2] = bimg.data[p + 2];
          }
    }
  ctx.putImageData(img, 0, 0);
  bmp.close();
  return new Promise((res) => c.toBlob((b) => res(b!), "image/jpeg", 0.85));
}

export async function blobToBase64(blob: Blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
