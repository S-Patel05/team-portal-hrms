/**
 * Client IP resolution (security finding: a client-chosen X-Forwarded-For bypassed the share
 * rate limits and forged audit, sign-in, session and acknowledgement IPs).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_IP_HEADER, normalizeIp, resolveClientIp, trustedProxyHops } from "@/platform/http/client-ip";
import { withResolvedClientIp } from "@/platform/http/auth-request";

const h = (init: Record<string, string>) => new Headers(init);
const ROOT = path.resolve(__dirname, "../..");

describe("resolveClientIp", () => {
  it("trusts no forwarding header without a configured proxy", () => {
    expect(resolveClientIp(h({ "x-forwarded-for": "203.0.113.77" }), 0)).toBeNull();
    expect(resolveClientIp(h({ "x-real-ip": "203.0.113.77" }), 0)).toBeNull();
    expect(resolveClientIp(h({}), 0)).toBeNull();
  });

  it("ignores the client-chosen left-most entries behind one appending proxy", () => {
    // Client sent "198.51.100.9"; the proxy appended the address it saw.
    expect(resolveClientIp(h({ "x-forwarded-for": "198.51.100.9, 192.0.2.44" }), 1)).toBe("192.0.2.44");
    expect(resolveClientIp(h({ "x-forwarded-for": "198.51.100.10, 192.0.2.44" }), 1)).toBe("192.0.2.44");
    // An overwriting proxy (Caddy, Traefik) leaves a single entry.
    expect(resolveClientIp(h({ "x-forwarded-for": "192.0.2.44" }), 1)).toBe("192.0.2.44");
  });

  it("counts hops from the right with a chain of proxies", () => {
    const xff = "6.6.6.6, 192.0.2.44, 10.0.0.2";
    expect(resolveClientIp(h({ "x-forwarded-for": xff }), 2)).toBe("192.0.2.44");
    expect(resolveClientIp(h({ "x-forwarded-for": "192.0.2.44" }), 2)).toBe("192.0.2.44");
  });

  it("rotating the spoofed part never changes the resolved address", () => {
    const seen = new Set(Array.from({ length: 20 }, (_, i) => resolveClientIp(h({ "x-forwarded-for": `198.51.100.${i}, 192.0.2.44` }), 1)));
    expect([...seen]).toEqual(["192.0.2.44"]);
  });

  it("falls back to X-Real-IP set by the trusted proxy, and rejects non-addresses", () => {
    expect(resolveClientIp(h({ "x-real-ip": "192.0.2.5" }), 1)).toBe("192.0.2.5");
    expect(resolveClientIp(h({ "x-forwarded-for": "198.51.100.1, not-an-ip" }), 1)).toBeNull();
    expect(resolveClientIp(h({ "x-forwarded-for": " , " }), 1)).toBeNull();
  });

  it("normalizes ports, brackets and IPv4-mapped IPv6", () => {
    expect(normalizeIp("192.0.2.1:5678")).toBe("192.0.2.1");
    expect(normalizeIp("[2001:db8::1]:443")).toBe("2001:db8::1");
    expect(normalizeIp("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(normalizeIp("2001:DB8::1")).toBe("2001:db8::1");
    expect(normalizeIp("<script>")).toBeNull();
  });

  it("reads TRUSTED_PROXY_HOPS defensively", () => {
    expect(trustedProxyHops(undefined)).toBe(0);
    expect(trustedProxyHops("1")).toBe(1);
    expect(trustedProxyHops("-1")).toBe(0);
    expect(trustedProxyHops("abc")).toBe(0);
    expect(trustedProxyHops("1.5")).toBe(0);
  });
});

describe("auth route client IP header", () => {
  it("replaces a client-supplied header with the resolved address", async () => {
    const req = new Request("http://localhost/api/auth/dev/sign-in", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.77, 192.0.2.44", [CLIENT_IP_HEADER]: "203.0.113.77", "content-type": "application/json" },
      body: JSON.stringify({ employeeId: "x" }),
    });
    const out = withResolvedClientIp(req, 1);
    expect(out.headers.get(CLIENT_IP_HEADER)).toBe("192.0.2.44");
    expect(await out.json()).toEqual({ employeeId: "x" });
    expect(out.method).toBe("POST");
  });

  it("drops the header when no proxy is trusted", () => {
    const req = new Request("http://localhost/api/auth/get-session", { headers: { "x-forwarded-for": "203.0.113.77", [CLIENT_IP_HEADER]: "203.0.113.77" } });
    expect(withResolvedClientIp(req, 0).headers.get(CLIENT_IP_HEADER)).toBeNull();
  });

  it("Better Auth reads only the resolved header and the auth route resolves it", () => {
    const server = readFileSync(path.join(ROOT, "src/platform/auth/server.ts"), "utf8");
    expect(server).toMatch(/ipAddress:\s*\{\s*ipAddressHeaders:\s*\[CLIENT_IP_HEADER\]\s*\}/);
    const route = readFileSync(path.join(ROOT, "src/app/api/auth/[...all]/route.ts"), "utf8");
    expect(route).toMatch(/handler\.GET\(withResolvedClientIp\(request\)\)/);
    expect(route).toMatch(/handler\.POST\(withResolvedClientIp\(request\)\)/);
  });

  it("request metadata never takes the left-most X-Forwarded-For entry", () => {
    const meta = readFileSync(path.join(ROOT, "src/platform/http/request-meta.ts"), "utf8");
    expect(meta).toMatch(/resolveClientIp\(h, trustedProxyHops\(\)\)/);
    expect(meta).not.toMatch(/split\(","\)\[0\]/);
  });
});
