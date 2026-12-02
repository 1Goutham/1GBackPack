import { parseCssColor } from "../color";
import type { DomFacts } from "../types";

// Script / markup fingerprints for stack inference from a live page.
const FINGERPRINTS: { name: string; re: RegExp; evidence: string; confidence: number }[] = [
  { name: "GSAP", re: /gsap(\.min)?\.js|\/gsap@|greensock|ScrollTrigger/i, evidence: "gsap script", confidence: 0.92 },
  { name: "Framer Motion", re: /framer-motion|data-framer-|motion\.div|framerusercontent/i, evidence: "framer-motion markers", confidence: 0.85 },
  { name: "Framer (site builder)", re: /framerusercontent\.com|data-framer-name/i, evidence: "Framer hosted assets", confidence: 0.9 },
  { name: "Three.js / WebGL", re: /three(\.module)?(\.min)?\.js|\/three@|THREE\.|webgl/i, evidence: "three.js / webgl", confidence: 0.85 },
  { name: "Lottie", re: /lottie(-web|-player)?|bodymovin/i, evidence: "lottie player", confidence: 0.9 },
  { name: "Rive", re: /@rive-app|rive\.wasm|\.riv["']/i, evidence: "rive runtime", confidence: 0.9 },
  { name: "Spline", re: /spline\.design|@splinetool/i, evidence: "spline scene", confidence: 0.9 },
  { name: "Next.js", re: /__NEXT_DATA__|\/_next\/static/i, evidence: "_next assets", confidence: 0.95 },
  { name: "Nuxt", re: /__NUXT__|\/_nuxt\//i, evidence: "_nuxt assets", confidence: 0.95 },
  { name: "Astro", re: /astro-island|\/_astro\//i, evidence: "astro islands", confidence: 0.9 },
  { name: "Webflow", re: /webflow\.(js|com)|data-wf-page/i, evidence: "webflow attributes", confidence: 0.95 },
  { name: "Wix", re: /wixstatic|wix\.com/i, evidence: "wix assets", confidence: 0.9 },
  { name: "Tailwind CSS", re: /tailwind|class="[^"]*\b(flex|grid) [^"]*\b(px|py|gap)-\d/i, evidence: "utility classes", confidence: 0.7 },
  { name: "Lenis smooth scroll", re: /lenis|@studio-freight/i, evidence: "lenis", confidence: 0.85 },
  { name: "Locomotive Scroll", re: /locomotive-scroll|data-scroll-container/i, evidence: "locomotive", confidence: 0.85 },
  { name: "Barba.js", re: /barba(\.min)?\.js|data-barba/i, evidence: "barba page transitions", confidence: 0.85 },
  { name: "React", re: /react(-dom)?(\.production)?(\.min)?\.js|data-reactroot|__reactFiber/i, evidence: "react runtime", confidence: 0.75 },
  { name: "Vue", re: /vue(\.runtime)?(\.global)?(\.prod)?\.js|data-v-[0-9a-f]{6}/i, evidence: "vue runtime", confidence: 0.8 },
  { name: "Shopify", re: /cdn\.shopify\.com/i, evidence: "shopify cdn", confidence: 0.95 },
];

const count = <T,>(arr: T[]) => {
  const m = new Map<T, number>();
  for (const v of arr) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

const pxOf = (v: string) => {
  const m = v.match(/([\d.]+)(px|rem|em)/);
  if (!m) return null;
  return m[2] === "px" ? +m[1] : +m[1] * 16;
};

/**
 * Analyse raw HTML + CSS text. Runs on the server (web) and in the renderer (desktop, where the
 * CSS comes from computed styles of the live page). No DOM APIs: regex over text on purpose.
 */
export function analyseMarkup(url: string, html: string, css: string, extra?: Partial<DomFacts>): DomFacts {
  const meta = (name: string) =>
    html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']+)`, "i"))?.[1] ??
    html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:name|property)=["']${name}["']`, "i"))?.[1];
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
  const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)/gi)].map((m) => m[1]).slice(0, 60);
  const all = html + "\n" + css;

  const colorTokens = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\)|hsla?\([^)]+\)|oklch\([^)]+\)/g)]
    .map((m) => parseCssColor(m[0])).filter((v): v is string => !!v);
  const customProps = [...css.matchAll(/(--[\w-]+)\s*:\s*([^;}{]+)/g)].slice(0, 400).map((m) => ({ name: m[1], value: m[2].trim() }));
  const fonts = count([...css.matchAll(/font-family\s*:\s*([^;}{]+)/gi)]
    .map((m) => m[1].split(",")[0].replace(/["']/g, "").trim())
    .filter((f) => f && !/^(inherit|initial|var\(|-apple-system|system-ui|sans-serif|serif|monospace)/i.test(f)));
  const fontSizes = [...css.matchAll(/font-size\s*:\s*([^;}{]+)/gi)].map((m) => pxOf(m[1])).filter((v): v is number => !!v).map((v) => Math.round(v));
  const radii = [...css.matchAll(/border-radius\s*:\s*([^;}{]+)/gi)].map((m) => pxOf(m[1])).filter((v): v is number => v !== null && v < 200);
  const easings = count([...css.matchAll(/cubic-bezier\([^)]+\)/gi)].map((m) => m[0].replace(/\s+/g, "")));
  const durations = [...css.matchAll(/(?:transition|animation)(?:-duration)?\s*:[^;}{]*?([\d.]+)(m?s)\b/gi)]
    .map((m) => (m[2] === "s" ? +m[1] * 1000 : +m[1])).filter((v) => v > 0 && v < 10000);

  const fingerprints = FINGERPRINTS.filter((f) => f.re.test(all) || scripts.some((s) => f.re.test(s)))
    .map(({ name, evidence, confidence }) => ({ name, evidence, confidence }));

  return {
    url,
    title,
    description: meta("description") ?? meta("og:description"),
    generator: meta("generator"),
    themeColor: meta("theme-color"),
    colors: count(colorTokens).slice(0, 24).map(([value, n]) => ({ value, count: n })),
    customProps: customProps.slice(0, 80),
    fonts: fonts.slice(0, 6).map(([family, n]) => ({ family, count: n })),
    fontSizes: [...new Set(fontSizes)].sort((a, b) => a - b),
    radii: [...new Set(radii)].sort((a, b) => a - b),
    shadows: (css.match(/box-shadow\s*:/gi) ?? []).length,
    backdropBlur: (css.match(/backdrop-filter\s*:\s*[^;]*blur/gi) ?? []).length,
    gradients: (css.match(/(linear|radial|conic)-gradient\(/gi) ?? []).length,
    easings: easings.slice(0, 10).map(([value, n]) => ({ value, count: n })),
    durations: [...new Set(durations)].sort((a, b) => a - b).slice(0, 16),
    keyframes: (css.match(/@keyframes/gi) ?? []).length,
    scripts,
    fingerprints,
    ogImage: meta("og:image") ? new URL(meta("og:image")!, url).toString() : undefined,
    ...extra,
  };
}
