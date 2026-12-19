/**
 * Content-Security-Policy for every HTML page the portal renders (authenticated pages, sign-in and
 * the public share page). Set per request by `src/proxy.ts`, which also forwards it as a REQUEST
 * header: Next.js reads the nonce from there and stamps it on its own inline and bootstrap scripts,
 * and the root layout reads `x-nonce` for the theme script. `'strict-dynamic'` lets those
 * nonce-trusted scripts load the app's chunks; nothing else may execute.
 *
 * Route handlers that serve files, demo frames and rendered documents keep their own, stricter
 * policies and are not covered by the proxy.
 */
export const NONCE_HEADER = "x-nonce";

export interface CspOptions {
  nonce: string;
  /** Origin that serves sandboxed demos (DEMO-02); the only origin the portal may frame. */
  demoOrigin: string | null;
  /** `next dev` needs eval for React's debugging features and a websocket for HMR. */
  dev: boolean;
}

/** A fresh base64 nonce (128 bits). */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function originOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

export function buildContentSecurityPolicy({ nonce, demoOrigin, dev }: CspOptions): string {
  const demo = originOf(demoOrigin);
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])]],
    // Inline style attributes are pervasive (Radix positioning, charts, Mermaid SVG). Scripts are the
    // XSS boundary; styles cannot run code.
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:"]],
    ["font-src", ["'self'", "data:"]],
    ["connect-src", ["'self'", ...(dev ? ["ws:", "wss:"] : [])]],
    ["frame-src", demo ? [demo] : ["'none'"]],
    ["worker-src", ["'self'", "blob:"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'none'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];
  return directives.map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
}
