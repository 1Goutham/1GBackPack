"use client";
import { Check, Copy, Download } from "lucide-react";
import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Source } from "@/lib/types";
import { download } from "@/lib/exporter";

export const spring = { type: "spring" as const, stiffness: 400, damping: 30 };

export function cx(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(" "); }

export function Button({ variant = "ghost", size = "md", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "soft" | "danger"; size?: "sm" | "md" }) {
  return (
    <button
      {...p}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-[background,transform,color] active:scale-[0.97] disabled:opacity-40 disabled:pointer-events-none select-none",
        size === "sm" ? "h-7 px-2.5 text-[12.5px]" : "h-9 px-3.5 text-[13.5px]",
        variant === "primary" && "bg-accent text-accent-ink hover:bg-accent-2",
        variant === "soft" && "raised text-ink hover:bg-line",
        variant === "ghost" && "text-ink-2 hover:text-ink hover:bg-raised",
        variant === "danger" && "text-err hover:bg-err/10",
        className,
      )}
    />
  );
}

/** Every claim shows how confident it is. Colour encodes the band; the number is always visible. */
export function Conf({ value, source, className }: { value: number; source?: Source; className?: string }) {
  const tone = value >= 0.75 ? "text-ok border-ok/30 bg-ok/10" : value >= 0.5 ? "text-warn border-warn/30 bg-warn/10" : "text-muted border-line bg-raised";
  return (
    <span title={source ? `confidence ${value.toFixed(2)} · ${source}` : `confidence ${value.toFixed(2)}`}
      className={cx("mono inline-flex items-center gap-1 rounded-md border px-1.5 py-px text-[10.5px] leading-4 tabular-nums", tone, className)}>
      {value.toFixed(2)}{source && <span className="opacity-60">{source === "measured" ? "m" : source === "dom" ? "dom" : source === "model" ? "ai" : "h"}</span>}
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size = "md" }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; size?: "sm" | "md" }) {
  return (
    <div role="tablist" className="inline-flex rounded-lg bg-bg-2 border border-line-soft p-0.5">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={cx("rounded-md px-2.5 transition-colors", size === "sm" ? "h-6 text-[12px]" : "h-7 text-[12.5px]",
            value === o.value ? "bg-raised text-ink shadow-[0_1px_0_rgb(255_255_255/0.05)_inset]" : "text-muted hover:text-ink-2")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Swatch({ hex, label, sub, size = 28 }: { hex: string; label?: string; sub?: string; size?: number }) {
  const [copied, setCopied] = useState(false);
  return (
    <button onClick={() => { navigator.clipboard?.writeText(hex); setCopied(true); setTimeout(() => setCopied(false), 900); }}
      className="group flex items-center gap-2 text-left min-w-0" title={`Copy ${hex}`}>
      <span className="shrink-0 rounded-md border border-white/10" style={{ background: hex, width: size, height: size }} />
      {label !== undefined && (
        <span className="min-w-0">
          <span className="block text-[12.5px] text-ink truncate">{label}</span>
          <span className="mono block text-[10.5px] text-muted">{copied ? "copied" : sub ?? hex}</span>
        </span>
      )}
    </button>
  );
}

export function Code({ code, name, lang }: { code: string; name?: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative rounded-xl border border-line-soft bg-[#100d0b] overflow-hidden">
      <div className="flex items-center justify-between border-b border-line-soft px-3 h-9">
        <span className="mono text-[11px] text-muted">{name ?? lang}</span>
        <div className="flex gap-1">
          <Button size="sm" onClick={() => { navigator.clipboard?.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1000); }}>
            {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy"}
          </Button>
          {name && <Button size="sm" onClick={() => download(name, code)}><Download size={13} /> Save</Button>}
        </div>
      </div>
      <pre className="mono text-[11.5px] leading-[1.55] text-ink-2 p-3 overflow-auto max-h-[52vh] whitespace-pre">{code}</pre>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[12px] text-muted mb-1">{label}</span>
      {children}
      {hint && <span className="block text-[11.5px] text-muted mt-1">{hint}</span>}
    </label>
  );
}

export const inputCls = "w-full h-9 rounded-lg bg-bg-2 border border-line px-3 text-[13.5px] text-ink placeholder:text-muted/70 outline-none focus:border-accent/60";

export function Meter({ value, label, tone = "accent" }: { value: number; label?: string; tone?: "accent" | "ok" | "warn" | "err" }) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      {label && <span className="text-[12px] text-ink-2 w-24 shrink-0 truncate">{label}</span>}
      <div className="h-1.5 flex-1 rounded-full bg-bg-2 overflow-hidden">
        <div className={cx("h-full rounded-full transition-[width] duration-500", { accent: "bg-accent", ok: "bg-ok", warn: "bg-warn", err: "bg-err" }[tone])} style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
      </div>
      <span className="mono text-[11px] text-muted w-8 text-right tabular-nums">{value.toFixed(2)}</span>
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-16 px-6 gap-3">
      <div className="text-muted">{icon}</div>
      <div className="text-ink text-[15px] font-medium">{title}</div>
      {children && <div className="text-muted text-[13px] max-w-md">{children}</div>}
    </div>
  );
}
