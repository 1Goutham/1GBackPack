// Colour maths in OKLab / OKLCH. Pure functions, no DOM.

export type RGB = [number, number, number]; // 0..255
export type Lab = [number, number, number]; // OKLab

const toLinear = (c: number) => {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const fromLinear = (c: number) => {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(v * 255)));
};

// Precomputed sRGB -> linear table for speed in hot loops.
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) LIN[i] = toLinear(i);

export function rgbToOklab(r: number, g: number, b: number): Lab {
  const lr = LIN[r | 0], lg = LIN[g | 0], lb = LIN[b | 0];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToRgb([L, a, b]: Lab): RGB {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

export const labToLch = ([L, a, b]: Lab): [number, number, number] => {
  const C = Math.hypot(a, b);
  let H = (Math.atan2(b, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return [L, C, C < 0.005 ? 0 : H];
};
export const lchToLab = ([L, C, H]: [number, number, number]): Lab => [
  L, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180),
];

export const deltaE = (a: Lab, b: Lab) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export const rgbToHex = ([r, g, b]: RGB) =>
  "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");

export function hexToRgb(hex: string): RGB {
  let h = hex.replace("#", "").trim();
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const hexToLab = (hex: string) => {
  const [r, g, b] = hexToRgb(hex);
  return rgbToOklab(r, g, b);
};
export const hexToOklch = (hex: string) => labToLch(hexToLab(hex));
export const oklchToHex = (lch: [number, number, number]) => rgbToHex(oklabToRgb(lchToLab(lch)));

export const fmtOklch = ([L, C, H]: [number, number, number]) =>
  `oklch(${L.toFixed(2)} ${C.toFixed(3)} ${Math.round(H)})`;

/** WCAG 2 relative luminance contrast ratio. */
export function contrastRatio(h1: string, h2: string) {
  const lum = (hex: string) => {
    const [r, g, b] = hexToRgb(hex);
    return 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b];
  };
  const a = lum(h1), b = lum(h2);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function mixHex(a: string, b: string, t: number) {
  const la = hexToLab(a), lb = hexToLab(b);
  return rgbToHex(oklabToRgb([la[0] + (lb[0] - la[0]) * t, la[1] + (lb[1] - la[1]) * t, la[2] + (lb[2] - la[2]) * t]));
}

const HUES: [number, string][] = [
  [20, "red"], [45, "coral"], [70, "orange"], [95, "amber"], [110, "yellow"], [135, "lime"],
  [160, "green"], [185, "teal"], [215, "cyan"], [245, "blue"], [275, "indigo"], [300, "violet"],
  [330, "magenta"], [355, "pink"], [380, "red"],
];

/** Short human name for a colour, used for search ("deep navy", "warm grey"). */
export function colourName(hex: string) {
  const [L, C, H] = hexToOklch(hex);
  const light = L < 0.25 ? "deep " : L < 0.45 ? "dark " : L > 0.9 ? "pale " : L > 0.75 ? "light " : "";
  if (C < 0.03) {
    if (L < 0.12) return "black";
    if (L > 0.97) return "white";
    const warm = C > 0.008 && (H < 100 || H > 330) ? "warm " : C > 0.008 && H > 180 && H < 300 ? "cool " : "";
    return `${light}${warm}grey`.trim();
  }
  let name = "red";
  for (const [h, n] of HUES) if (H < h) { name = n; break; }
  if (name === "blue" && L < 0.35) name = "navy";
  if ((name === "orange" || name === "amber") && L < 0.5) name = "brown";
  return `${light}${C < 0.07 ? "muted " : ""}${name}`.trim();
}

/** Parse any CSS colour literal we can handle cheaply (hex, rgb[a], hsl[a], oklch). */
export function parseCssColor(v: string): string | null {
  v = v.trim().toLowerCase();
  if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(v)) return rgbToHex(hexToRgb(v));
  let m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (m) {
    if (m[4] && parseFloat(m[4]) === 0) return null;
    return rgbToHex([+m[1], +m[2], +m[3]].map((x) => Math.min(255, Math.round(x))) as RGB);
  }
  m = v.match(/^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/);
  if (m) {
    const h = +m[1] / 360, s = +m[2] / 100, l = +m[3] / 100;
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      const a = s * Math.min(l, 1 - l);
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return rgbToHex([f(0), f(8), f(4)]);
  }
  m = v.match(/^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)/);
  if (m) return oklchToHex([m[2] ? +m[1] / 100 : +m[1], +m[3], +m[4]]);
  return null;
}
