import type { NextConfig } from "next";

// Two build targets from one codebase:
//  - web (default): full Next.js app for Vercel, including the /api/inspect URL analyser.
//  - desktop (BUILD_TARGET=desktop): static export loaded by Electron. Server routes are
//    named `route.web.ts`, so they drop out of the desktop build; Electron's main process
//    does URL capture itself (real screenshot + computed CSS).
const desktop = process.env.BUILD_TARGET === "desktop";

const config: NextConfig = {
  reactStrictMode: true,
  pageExtensions: desktop ? ["tsx", "ts"] : ["tsx", "ts", "web.ts"],
  ...(desktop ? { output: "export" as const, trailingSlash: true } : {}),
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_TARGET: desktop ? "desktop" : "web" },
};

export default config;
