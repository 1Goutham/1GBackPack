// Bag-Bench (mini): run the perception + rebuild loop on fixtures with known ground truth.
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { buildGenome } from "../lib/perception/genome";
import { sceneFromGenome, verifyLoop } from "../lib/rebuild/loop";
import { deltaE, hexToLab, hexToRgb, rgbToHex } from "../lib/color";
// CSS opacity composites in gamma-encoded sRGB, so the synthetic reel does too.
const mixSrgb = (a: string, b: string, t: number) => { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex([0, 1, 2].map((i) => Math.round(A[i] + (B[i] - A[i]) * t)) as [number, number, number]); };
import { motionPass, bezierY } from "../lib/perception/motion";
import { renderScene } from "../lib/rebuild/render";
import { downscale } from "../lib/perception/raster";

const truth: Record<string, { bg: string; accent: string; family: string[] }> = {
  "dark-saas": { bg: "#0b0d14", accent: "#6d5efc", family: ["Dark SaaS glow", "Apple-glass"] },
  swiss: { bg: "#f4f1ea", accent: "#e2231a", family: ["Swiss / International", "Minimal mono", "Editorial"] },
  brutal: { bg: "#ffde59", accent: "#ff5ca8", family: ["Neo-brutalist"] },
};

const dir = path.join(process.cwd(), "bench", "fixtures");
(async () => {
  let pass = 0, total = 0;
  for (const [name, t] of Object.entries(truth)) {
    const png = PNG.sync.read(fs.readFileSync(path.join(dir, name + ".png")));
    const raster = { w: png.width, h: png.height, data: new Uint8ClampedArray(png.data) };
    const t0 = Date.now();
    const g = await buildGenome(raster);
    const ms = Date.now() - t0;
    const bgErr = deltaE(hexToLab(g.colour.roles.bg), hexToLab(t.bg)) * 100;
    const accErr = Math.min(...g.colour.palette.map((s) => deltaE(hexToLab(s.hex), hexToLab(t.accent)))) * 100;
    const fam = t.family.includes(g.lineage.family.value);
    const steps = await verifyLoop(raster, sceneFromGenome(g), { threshold: 0.85, budget: 10 });
    const last = steps[steps.length - 1].iteration;
    console.log(`\n== ${name}  (${ms}ms digest)`);
    console.log(`  bg ${g.colour.roles.bg} ΔE ${bgErr.toFixed(1)} | accent-in-palette ΔE ${accErr.toFixed(1)} | text ${g.colour.roles.text} accent ${g.colour.roles.accent}`);
    console.log(`  lineage ${g.lineage.family.value} ${g.lineage.family.confidence} ${fam ? "✓" : "✗"} alts ${g.lineage.alternatives.map(a=>a.name+" "+a.confidence).join(", ")}`);
    console.log(`  boxes ${g.structure.layout.length} kinds ${JSON.stringify(g.structure.layout.reduce((m:any,b)=>(m[b.kind]=(m[b.kind]||0)+1,m),{}))} cols ${g.structure.columns.value} radius ${g.structure.radius.value} base ${g.structure.baseUnit.value} scale ${g.structure.spacingScale}`);
    console.log(`  comps ${g.structure.components.map(c=>c.name).join(", ")} | type ${g.type.classification.value} ratio ${g.type.scaleRatio.value} sizes ${g.type.sizes} weight ${g.type.weights.value}`);
    console.log(`  material ${JSON.stringify({grain:g.material.grain,glow:g.material.glow,glass:g.material.glass,shadow:g.material.shadow,flat:g.material.flatness})}`);
    console.log(`  stack ${g.stack.map(s=>s.name+" "+s.confidence).join(", ")} | techniques ${g.techniques.join(", ")}`);
    console.log(`  rebuild: ${steps.map(s => s.iteration.score).join(" → ")}  final ssim ${last.ssim} paletteΔE ${last.palette} layout ${last.layout}`);
    total += 3; pass += (bgErr < 3 ? 1 : 0) + (accErr < 5 ? 1 : 0) + (fam ? 1 : 0);
  }
  // ---- motion: synthetic reel with exact ground truth
  const truthBez: [number, number, number, number] = [0.22, 1, 0.36, 1];
  const DUR = 700, STAG = 150, START = 300, fps = 24;
  const frames = [];
  for (let i = 0; i < Math.round(2.0 * fps); i++) {
    const t = (i / fps) * 1000;
    const boxes = [0, 1, 2].map((k) => {
      const x = Math.max(0, Math.min(1, (t - START - k * STAG) / DUR));
      const p = x <= 0 ? 0 : bezierY(x, truthBez);
      return { x: 0.06 + k * 0.31, y: 0.35 + (1 - p) * 0.17, w: 0.27, h: 0.42, fill: mixSrgb("#101418", ["#2b6cff", "#ff5d8f", "#ffc93c"][k], p), kind: "block" as const, radius: 0.02 };
    });
    frames.push({ t, r: downscale(renderScene({ bg: "#101418", boxes, aspect: 16 / 9 }, 896), 112) }); // supersampled = antialiased like real video
  }
  const mo = motionPass(frames, 2000);
  const fitted = mo.curves.filter((c) => c.property !== "cut");
  console.log(`\n== motion (synthetic: 3 cards, ${truthBez.join(",")} ${DUR}ms stagger ${STAG}ms)`);
  for (const c of fitted) {
    const xs = Array.from({ length: 21 }, (_, i) => i / 20);
    const curveErr = Math.max(...xs.map((x) => Math.abs(bezierY(x, c.bezier) - bezierY(x, truthBez))));
    console.log(`  ${c.target} ${c.property} ${c.direction} ${c.easing} (${c.named}) ${c.duration_ms}ms @${c.start_ms} stagger ${c.stagger_ms} | max curve dev ${(curveErr * 100).toFixed(1)}% dur err ${(((c.duration_ms - DUR) / DUR) * 100).toFixed(0)}%`);
  }
  const ok = fitted.length === 3 && fitted.every((c) => Math.abs(c.duration_ms - DUR) / DUR < 0.2);
  total += 1; pass += ok ? 1 : 0;
  console.log(`\nBag-Bench mini: ${pass}/${total} checks passed`);
})();
