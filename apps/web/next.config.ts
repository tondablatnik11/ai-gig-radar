import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// Monorepo: jediný .env.local je v kořeni repa (sdílí ho web i skripty).
// Next se spouští s cwd = apps/web; na Vercelu soubor není a proměnné jdou z nastavení projektu.
const rootEnvFile = resolve(process.cwd(), "..", "..", ".env.local");
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Soukromá aplikace – nic z ní nepatří do vyhledávačů
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Workspace balíčky exportují přímo TypeScript zdrojáky
  transpilePackages: ["@gig-radar/core"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
