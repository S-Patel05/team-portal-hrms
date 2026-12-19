import "server-only";

/**
 * Fixed-window in-memory rate limiter for the public share endpoints (single VPS process;
 * the reverse proxy adds a coarse global limit in production). Keys are hashed IPs.
 */
type G = typeof globalThis & { __kwShareRate?: Map<string, { count: number; resetAt: number }> };
const g = globalThis as G;
const buckets = (g.__kwShareRate ??= new Map());

export const LIMITS = {
  view: { max: 60, windowMs: 60_000 },
  code: { max: 5, windowMs: 15 * 60_000 },
  /** Codes per link and per recipient address, whatever IP asks (keys: link id, link id + email). */
  codeLink: { max: 10, windowMs: 60 * 60_000 },
  codeRecipient: { max: 5, windowMs: 60 * 60_000 },
  ack: { max: 10, windowMs: 15 * 60_000 },
  download: { max: 20, windowMs: 60_000 },
  demo: { max: 30, windowMs: 60_000 },
  image: { max: 240, windowMs: 60_000 },
} as const;

export function rateLimited(kind: keyof typeof LIMITS, key: string | null): boolean {
  const { max, windowMs } = LIMITS[kind];
  const k = `${kind}:${key ?? "anon"}`;
  const now = Date.now();
  const b = buckets.get(k);
  if (!b || b.resetAt <= now) {
    buckets.set(k, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 50_000) for (const [kk, v] of buckets) if (v.resetAt <= now) buckets.delete(kk);
    return false;
  }
  b.count += 1;
  return b.count > max;
}

/** Tests. */
export function resetRateLimits() {
  buckets.clear();
}
