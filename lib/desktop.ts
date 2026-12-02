// Contract between the Next.js renderer and the Electron preload (window.bagpack).
export interface DesktopBridge {
  platform: string;
  captureUrl?: (url: string) => Promise<{ png: ArrayBuffer; html: string; css: string; fonts: { family: string; count: number }[] }>;
  syncSnapshot?: (json: string) => void;
  onThrow?: (cb: (p: { data: ArrayBuffer; mime: string; name: string; via?: "drop" | "mcp" | "screen"; sourceUrl?: string }) => void) => void;
  onCapture?: (cb: () => void) => void;
  saveFile?: (name: string, data: string | ArrayBuffer) => Promise<string | null>;
  snapshotPath?: () => Promise<string>;
  toggleFloating?: (on: boolean) => void;
  // floating bag window
  floatThrow?: (p: { data: ArrayBuffer; mime: string; name: string; via?: "drop"; sourceUrl?: string }) => void;
  floatOpen?: () => void;
  floatMenu?: () => void;
  mascot?: (m: MascotMsg) => void;
  onMascot?: (cb: (m: MascotMsg) => void) => void;
}

export interface MascotMsg { state: string; progress: number; queue: number; chip?: string; reduced: boolean }
