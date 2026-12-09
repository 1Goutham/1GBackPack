// Contract between the Next.js renderer and the Electron preload (window.bagpack).
export type ThrowPayload = { data: ArrayBuffer; mime: string; name: string; via?: "drop" | "mcp" | "screen" | "paste"; sourceUrl?: string };

export interface DesktopBridge {
  platform: string;
  captureUrl?: (url: string) => Promise<{ png: ArrayBuffer; html: string; css: string; fonts: { family: string; count: number }[] }>;
  syncSnapshot?: (json: string) => void;
  onThrow?: (cb: (p: ThrowPayload) => void) => void;
  onCapture?: (cb: () => void) => void;
  onPause?: (cb: (paused: boolean) => void) => void;
  onOpenRef?: (cb: (id: string, view?: "rebuild") => void) => void;
  onAi?: (cb: (id: string, cancel: boolean) => void) => void;
  notify?: (title: string, body: string, refId?: string) => void;
  saveFile?: (name: string, data: string | ArrayBuffer) => Promise<string | null>;
  snapshotPath?: () => Promise<string>;
  toggleFloating?: (on: boolean) => void;
  mascot?: (m: MascotMsg) => void;
  /** Render HTML in a hidden real Chromium window (JS disabled) and return a PNG. */
  renderHtml?: (html: string, width: number, height: number) => Promise<ArrayBuffer>;
  // floating bag window
  onMascot?: (cb: (m: MascotMsg) => void) => void;
  onFlash?: (cb: (text: string) => void) => void;
  floatThrow?: (p: ThrowPayload) => void;
  floatThrowImageUrl?: (url: string, page?: string) => Promise<boolean>;
  floatClipboard?: () => void;
  floatOpen?: (refId?: string, view?: "rebuild") => void;
  floatAi?: (refId: string, cancel?: boolean) => void;
  floatRecord?: () => void;
  floatPause?: (paused: boolean) => void;
  floatMenu?: () => void;
  floatResize?: (w: number, h: number) => void;
  floatDragStart?: () => void;
  floatDrag?: () => void;
  floatDragEnd?: () => void;
}

export interface RecentItem {
  id: string; name: string; status: string; progress: number; family?: string; conf?: number; thumb?: string;
  job?: import("./ai-jobs").AiJob; aiScore?: number; aiPassed?: boolean;
}
export interface MascotMsg {
  state: string; progress: number; queue: number; chip?: string; reduced: boolean;
  paused?: boolean; recording?: number | null; pass?: string; recent?: RecentItem[]; aiReady?: boolean;
}
