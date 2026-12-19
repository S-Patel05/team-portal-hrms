import { isIP } from "node:net";

/**
 * Client IP resolution behind a known number of trusted reverse proxies.
 *
 * `X-Forwarded-For` is written by whoever sends the request. Its LEFT-most entry is chosen by
 * the client, so it can never identify the client. A proxy that appends (nginx
 * `$proxy_add_x_forwarded_for`, most load balancers) or overwrites (Caddy and Traefik by
 * default) adds the address it saw on its socket at the RIGHT end. With `hops` trusted proxies
 * in front of the app, the client is therefore the entry `hops` places from the right.
 *
 * `hops = 0` means no trusted proxy: every forwarding header is client-controlled. Next.js fills
 * `X-Forwarded-For` from the socket only when the client sent none, so the header cannot tell the
 * socket address from a forged one, and the address is reported as unknown (null). Production sits
 * behind Caddy/Traefik and sets TRUSTED_PROXY_HOPS=1 (docker-compose.yml, README "Deployment").
 *
 * Pure and dependency-free so the proxy, Better Auth and request metadata share one rule.
 */

/** Header the auth route sets from this resolver, and the only IP header Better Auth reads. */
export const CLIENT_IP_HEADER = "x-kw-client-ip";

type HeaderSource = { get(name: string): string | null };

/** Strip a port and IPv6 brackets, unwrap IPv4-mapped IPv6; null when the value is not an IP address. */
export function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let v = raw.trim();
  if (!v) return null;
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(v);
  if (bracketed) v = bracketed[1]!;
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(v)) v = v.slice(0, v.lastIndexOf(":"));
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(v);
  if (mapped) v = mapped[1]!;
  return isIP(v) ? v.toLowerCase() : null;
}

/**
 * The client IP for a request that passed through `hops` trusted proxies, or null when it cannot
 * be determined without trusting the client.
 */
export function resolveClientIp(headers: HeaderSource, hops: number): string | null {
  if (!Number.isInteger(hops) || hops < 1) return null;
  const fwd = headers.get("x-forwarded-for");
  if (fwd) {
    const chain = fwd.split(",").map((s) => s.trim()).filter(Boolean);
    if (chain.length === 0) return null;
    // Fewer entries than trusted hops: the outermost proxy saw the client directly.
    const idx = Math.max(0, chain.length - hops);
    return normalizeIp(chain[idx]);
  }
  // A trusted proxy that sets only X-Real-IP (nginx `proxy_set_header X-Real-IP $remote_addr`)
  // overwrites it, so its value is the socket address that proxy saw.
  return normalizeIp(headers.get("x-real-ip"));
}

/** TRUSTED_PROXY_HOPS read without the full env parser (the proxy and route wrappers call this per request). */
export function trustedProxyHops(raw: string | undefined = process.env.TRUSTED_PROXY_HOPS): number {
  const n = Number(raw ?? "0");
  return Number.isInteger(n) && n >= 0 && n <= 10 ? n : 0;
}
