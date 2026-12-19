import "server-only";
import { resolveClientIp, trustedProxyHops } from "./client-ip";

export interface RequestMeta {
  /** Client address resolved through TRUSTED_PROXY_HOPS (src/platform/http/client-ip.ts); null when unknown. */
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
}

/** Best-effort request metadata; returns nulls outside a Next request scope (worker, scripts). */
export async function getRequestMeta(): Promise<RequestMeta> {
  try {
    const { headers } = await import("next/headers");
    const h = await headers();
    return {
      ipAddress: resolveClientIp(h, trustedProxyHops()),
      userAgent: h.get("user-agent"),
      requestId: h.get("x-request-id"),
    };
  } catch {
    return { ipAddress: null, userAgent: null, requestId: null };
  }
}
