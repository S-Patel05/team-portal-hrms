import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

/**
 * Cache Components is deliberately OFF: every authenticated page reads the
 * session and must render per request. Do not enable it without auditing every
 * module for cross-user caching (pricing and payroll must never be cached).
 */
const securityHeaders = () => [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Production is HTTPS-only behind Caddy/Traefik (README "Reverse proxy"). Not sent by `next dev`,
  // where an HSTS pin on localhost would break every other local http:// app. Evaluated in
  // `headers()`, after `config()` below has settled NODE_ENV for the build.
  ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
];
// The page Content-Security-Policy carries a per-request nonce, so it is set in src/proxy.ts
// (src/platform/http/csp.ts), not here.

const nextConfig: NextConfig = {
  output: "standalone",
  // Product name for client bundles (src/config/brand.ts). Set APP_NAME at build time.
  env: { NEXT_PUBLIC_APP_NAME: process.env.APP_NAME?.trim() || process.env.NEXT_PUBLIC_APP_NAME?.trim() || "Team Portal" },
  experimental: {
    // `forbidden()` answers a real HTTP 403 with `forbidden.tsx` (pages and layouts decide
    // access before the response streams; tests/unit/route-status.test.ts).
    authInterrupts: true,
  },
  poweredByHeader: false,
  // Server builds on a memory-constrained host may skip the in-build type check because `pnpm typecheck`
  // already gates every commit (CI/local). Opt-in only: KW_SKIP_BUILD_TYPECHECK=1.
  typescript: { ignoreBuildErrors: process.env.KW_SKIP_BUILD_TYPECHECK === "1" },
  serverExternalPackages: ["pg", "pg-boss", "pino", "puppeteer-core", "pagedjs", "mammoth", "docx"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      // Everything except the demo origin route keeps X-Frame-Options: DENY.
      { source: "/((?!api/demos/frame/).*)", headers: securityHeaders() },
      // Demo origin (EXPORTS, DEMO-02): framed by the portal only, enforced by the route's
      // CSP `frame-ancestors` header, so X-Frame-Options must not be sent here.
      { source: "/api/demos/frame/:path*", headers: securityHeaders().filter((h) => h.key !== "X-Frame-Options") },
      // Web Push service worker (NOTIF-03): always revalidated so fixes roll out, and it may only
      // talk to this origin. Not covered by src/proxy.ts (no page CSP, no sign-in redirect).
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Content-Security-Policy", value: "default-src 'self'; connect-src 'self'; img-src 'self'" },
        ],
      },
      // Public share pages (DOC-05): never indexed, never cached.
      { source: "/share/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Cache-Control", value: "private, no-store" }] },
    ];
  },
};

/**
 * `next build` always emits production bundles (React's production build and
 * `process.env.NODE_ENV === "production"` inlined, which also compiles the dev-only login out).
 * With NODE_ENV=development in the build environment (a shell export or a copied env file),
 * the prerender workers would load React's DEVELOPMENT runtime next to those production
 * bundles, and prerendering `/_global-error` crashes with "Cannot read properties of null
 * (reading 'useContext')" (two React copies). A build is a production build, so align the
 * build process with its bundles before any worker starts. `next dev` is untouched.
 */
export default function config(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD && process.env.NODE_ENV !== "production") {
    console.warn(`[next.config] NODE_ENV=${process.env.NODE_ENV ?? "(unset)"} during \`next build\`; building for production.`);
    Reflect.set(process.env, "NODE_ENV", "production");
  }
  return nextConfig;
}
