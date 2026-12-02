"use client";
import { AnimatePresence, motion, useAnimationControls } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import type { MascotState } from "@/lib/bag";

/**
 * The bag. A state machine whose animation always carries real status:
 * idle · hungry (drag near) · gulp (captured) · chewing (digest, fill = progress) · full (backlog)
 * burp (genome ready, shows style chip) · confused (low confidence / failed) · sleeping (paused/offline).
 */
export function Mascot({ state, progress = 0, queue = 0, chip, size = 96, reduced = false, lean = 0, chipAlign = "right", forceChip = false }: {
  state: MascotState; progress?: number; queue?: number; chip?: string; size?: number; reduced?: boolean; lean?: number; chipAlign?: "right" | "center"; forceChip?: boolean;
}) {
  const body = useAnimationControls();
  const [blink, setBlink] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    if (reduced) return;
    let t: ReturnType<typeof setTimeout>;
    const loop = () => {
      t = setTimeout(() => {
        if (!mounted.current) return;
        setBlink(true);
        setTimeout(() => mounted.current && setBlink(false), 140);
        loop();
      }, 2600 + Math.random() * 2600);
    };
    loop();
    return () => { mounted.current = false; clearTimeout(t); };
  }, [reduced]);

  useEffect(() => {
    if (reduced) { body.set({ scaleX: 1, scaleY: 1, rotate: 0, y: 0 }); return; }
    const spring = { type: "spring" as const, stiffness: 400, damping: 30 };
    switch (state) {
      case "idle": body.start({ scaleX: 1, scaleY: [1, 1.025, 1], rotate: 0, y: 0, transition: { scaleY: { duration: 3.2, repeat: Infinity, ease: "easeInOut" }, default: spring } }); break;
      case "hungry": body.start({ scaleX: 1.04, scaleY: 1.06, rotate: lean * 12, y: -4, transition: spring }); break;
      case "gulp": body.start({ scaleX: [1, 1.18, 0.9, 1.04, 1], scaleY: [1, 0.78, 1.14, 0.97, 1], y: [0, 4, -6, 0, 0], rotate: 0, transition: { duration: 0.62, ease: [0.22, 1, 0.36, 1] } }); break;
      case "chewing": body.start({ scaleX: [1, 1.03, 1], scaleY: [1, 0.96, 1], rotate: 0, y: 0, transition: { duration: 0.42, repeat: Infinity, ease: "easeInOut" } }); break;
      case "full": body.start({ scaleX: 1.12, scaleY: 1.06, rotate: [-5, 5, -5], y: [0, -2, 0], transition: { rotate: { duration: 1.4, repeat: Infinity, ease: "easeInOut" }, y: { duration: 0.7, repeat: Infinity }, default: spring } }); break;
      case "burp": body.start({ scaleX: [1, 1.08, 1], scaleY: [1, 1.1, 1], y: [0, -8, 0], rotate: 0, transition: { duration: 0.55, ease: [0.34, 1.56, 0.64, 1] } }); break;
      case "confused": body.start({ rotate: 13, scaleX: 1, scaleY: 1, y: 0, transition: spring }); break;
      case "sleeping": body.start({ scaleX: 1.02, scaleY: [0.98, 1.0, 0.98], rotate: -4, y: 2, transition: { scaleY: { duration: 4, repeat: Infinity }, default: spring } }); break;
    }
  }, [state, lean, reduced, body]);

  const mouthOpen = state === "hungry" ? 9 : state === "gulp" ? 11 : state === "burp" ? 6 : 0;
  const eyesClosed = state === "sleeping" || (blink && state !== "hungry");
  const fill = state === "chewing" ? progress : state === "full" ? 1 : state === "burp" ? 1 : 0;

  if (reduced) {
    // Reduced motion: static icon + progress ring carries the same status.
    const r = size / 2 - 4, c = 2 * Math.PI * r;
    return (
      <div className="relative" style={{ width: size, height: size }} aria-label={`Bag ${state}${queue ? `, ${queue} queued` : ""}`} role="img">
        <svg width={size} height={size} className="absolute inset-0 -rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} stroke="#3a3129" strokeWidth="4" fill="none" />
          <circle cx={size / 2} cy={size / 2} r={r} stroke={state === "confused" ? "#ff7066" : "#ff8a3d"} strokeWidth="4" fill="none" strokeDasharray={c} strokeDashoffset={c * (1 - (state === "chewing" ? progress : 0))} strokeLinecap="round" />
        </svg>
        <BagSvg size={size} mouthOpen={0} eyesClosed={state === "sleeping"} fill={0} confused={state === "confused"} />
        {queue > 0 && <Badge n={queue} />}
      </div>
    );
  }

  return (
    <div className="relative select-none" style={{ width: size, height: size }} role="img" aria-label={`Bag ${state}${queue ? `, ${queue} queued` : ""}`}>
      <motion.div animate={body} style={{ originY: 1, width: size, height: size }}>
        <BagSvg size={size} mouthOpen={mouthOpen} eyesClosed={eyesClosed} fill={fill} confused={state === "confused"} chewing={state === "chewing"} />
      </motion.div>
      {queue > 0 && <Badge n={queue} />}
      <AnimatePresence>
        {state === "burp" && (
          <motion.div key="puff" initial={{ opacity: 0, scale: 0.4, y: 0 }} animate={{ opacity: [0, 0.9, 0], scale: [0.4, 1.2, 1.5], y: -22 }} exit={{ opacity: 0 }} transition={{ duration: 1.1 }}
            className="absolute left-1/2 top-1 -translate-x-1/2 w-6 h-6 rounded-full bg-ink/30 blur-[2px] pointer-events-none" />
        )}
        {state === "confused" && (
          <motion.div key="q" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="absolute -top-2 right-1 text-warn font-bold text-xl pointer-events-none">?</motion.div>
        )}
        {state === "sleeping" && (
          <motion.div key="z" initial={{ opacity: 0 }} animate={{ opacity: [0.2, 1, 0.2], y: [0, -6, 0] }} transition={{ duration: 2.4, repeat: Infinity }} className="mono absolute -top-1 right-0 text-info text-sm pointer-events-none">zZ</motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {chip && (forceChip || state === "burp" || state === "confused") && (
          <motion.div key={chip} initial={{ opacity: 0, y: 6, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4 }} transition={{ type: "spring", stiffness: 400, damping: 30 }}
            className={`absolute bottom-full mb-2 ${chipAlign === "center" ? "left-1/2 -translate-x-1/2" : "right-0"} whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-medium shadow-lg pointer-events-none ${state === "confused" ? "bg-warn text-accent-ink" : "bg-ink text-bg"}`}>
            {chip}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Badge({ n }: { n: number }) {
  return (
    <motion.span key={n} initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 20 }}
      className="mono absolute -top-1 -left-1 min-w-5 h-5 px-1 rounded-full bg-ink text-bg text-[11px] font-semibold grid place-items-center shadow">
      {n}
    </motion.span>
  );
}

export function BagSvg({ size, mouthOpen, eyesClosed, fill, confused, chewing }: { size: number; mouthOpen: number; eyesClosed: boolean; fill: number; confused?: boolean; chewing?: boolean }) {
  const fillH = 70 * Math.max(0, Math.min(1, fill));
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id="bagBody" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffa262" />
          <stop offset="1" stopColor="#f0742a" />
        </linearGradient>
        <clipPath id="bagClip"><rect x="18" y="34" width="84" height="74" rx="26" /></clipPath>
      </defs>
      {/* handle */}
      <path d="M44 36 C44 18, 76 18, 76 36" stroke="#c95d1e" strokeWidth="7" fill="none" strokeLinecap="round" />
      {/* straps */}
      <rect x="22" y="44" width="7" height="44" rx="3.5" fill="#c95d1e" opacity="0.6" />
      <rect x="91" y="44" width="7" height="44" rx="3.5" fill="#c95d1e" opacity="0.6" />
      {/* body */}
      <rect x="18" y="34" width="84" height="74" rx="26" fill="url(#bagBody)" />
      {/* digest fill level */}
      <g clipPath="url(#bagClip)">
        <motion.rect x="18" width="84" fill="#ffd2ad" opacity="0.35" initial={false} animate={{ y: 108 - fillH, height: fillH }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
      </g>
      {/* zip / mouth */}
      <motion.ellipse cx="60" cy="47" rx="26" fill="#3b1a07" initial={false}
        animate={{ ry: chewing ? [1.2, 5, 1.2] : mouthOpen || 1.2 }}
        transition={chewing ? { duration: 0.42, repeat: Infinity } : { type: "spring", stiffness: 400, damping: 30 }} />
      <path d="M34 47 H86" stroke="#7a3510" strokeWidth="1.6" strokeDasharray="2 2.4" opacity={mouthOpen ? 0 : 0.9} />
      <rect x="84" y="44" width="5" height="8" rx="1.5" fill="#ffe2c9" opacity={mouthOpen ? 0 : 1} />
      {/* eyes */}
      {eyesClosed ? (
        <g stroke="#2a1205" strokeWidth="2.4" strokeLinecap="round">
          <path d="M44 66 q4 3 8 0" fill="none" />
          <path d="M68 66 q4 3 8 0" fill="none" />
        </g>
      ) : (
        <g fill="#2a1205">
          <ellipse cx="48" cy="65" rx="4" ry={mouthOpen > 8 ? 5.4 : 4.6} />
          <ellipse cx="72" cy={confused ? 63 : 65} rx="4" ry={mouthOpen > 8 ? 5.4 : 4.6} />
          <circle cx="49.5" cy="63.4" r="1.3" fill="#fff" />
          <circle cx="73.5" cy={confused ? 61.4 : 63.4} r="1.3" fill="#fff" />
        </g>
      )}
      <ellipse cx="40" cy="74" rx="4" ry="2.4" fill="#ff6b6b" opacity="0.35" />
      <ellipse cx="80" cy="74" rx="4" ry="2.4" fill="#ff6b6b" opacity="0.35" />
      {/* front pocket */}
      <rect x="36" y="80" width="48" height="20" rx="9" fill="#e0621d" />
      <path d="M42 86 H78" stroke="#a84a14" strokeWidth="1.2" strokeDasharray="2 2" />
      <text x="60" y="97" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#ffe2c9" fontFamily="ui-sans-serif, system-ui">1G</text>
    </svg>
  );
}
