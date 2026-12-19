/**
 * Page Content-Security-Policy (nonce, set per request in src/proxy.ts) and HSTS (next.config.ts).
 * Live check against a running server: tests/http/route-status.http.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { buildContentSecurityPolicy, newNonce } from "@/platform/http/csp";
import { CLIENT_IP_HEADER } from "@/platform/http/client-ip";

function directives(csp: string): Map<string, string[]> {
  return new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name!, values]));
}

describe("page Content-Security-Policy", () => {
  it("only nonce-trusted scripts run in production", () => {
    const d = directives(buildContentSecurityPolicy({ nonce: "abc123==", demoOrigin: "https://demos.example.com/x", dev: false }));
    expect(d.get("script-src")).toEqual(["'self'", "'nonce-abc123=='", "'strict-dynamic'"]);
    expect(d.get("script-src")).not.toContain("'unsafe-inline'");
    expect(d.get("script-src")).not.toContain("'unsafe-eval'");
    expect(d.get("default-src")).toEqual(["'self'"]);
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(d.get("base-uri")).toEqual(["'none'"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(d.get("form-action")).toEqual(["'self'"]);
    expect(d.get("connect-src")).toEqual(["'self'"]);
    expect(d.get("frame-src")).toEqual(["https://demos.example.com"]);
  });

  it("allows eval and the HMR socket only in development", () => {
    const d = directives(buildContentSecurityPolicy({ nonce: "n", demoOrigin: null, dev: true }));
    expect(d.get("script-src")).toContain("'unsafe-eval'");
    expect(d.get("connect-src")).toContain("ws:");
    expect(d.get("frame-src")).toEqual(["'none'"]);
  });

  it("rejects a non-http demo origin", () => {
    expect(directives(buildContentSecurityPolicy({ nonce: "n", demoOrigin: "javascript:alert(1)", dev: false })).get("frame-src")).toEqual(["'none'"]);
  });

  it("nonces are fresh 128-bit values", () => {
    const a = newNonce();
    expect(Buffer.from(a, "base64")).toHaveLength(16);
    expect(newNonce()).not.toBe(a);
  });
});

describe("proxy", () => {
  afterEach(() => vi.unstubAllEnvs());

  async function run(path: string, init: { cookie?: string; headers?: Record<string, string> } = {}) {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DEMO_ORIGIN", "https://demos.example.com");
    vi.stubEnv("APP_URL", "https://portal.example.com");
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-that-is-long-enough-123");
    const { resetEnvCache } = await import("@/platform/env");
    resetEnvCache();
    const { proxy } = await import("@/proxy");
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set("cookie", init.cookie);
    return proxy(new NextRequest(`https://portal.example.com${path}`, { headers }));
  }

  it("sends a nonce CSP on app pages and forwards the nonce to rendering", async () => {
    const res = await run("/payroll", { cookie: "kw.session_token=abc", headers: { [CLIENT_IP_HEADER]: "203.0.113.9" } });
    const csp = res.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    expect(csp).toContain("frame-src https://demos.example.com");
    // Request headers forwarded to the page (Next exposes overrides as x-middleware-request-*).
    expect(res.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
    // A client cannot plant the resolved client IP header.
    expect(res.headers.get("x-middleware-override-headers")?.split(",")).not.toContain(CLIENT_IP_HEADER);
  });

  it("covers the public share page and sign-in without a session", async () => {
    for (const path of ["/share/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "/sign-in", "/sign-in/denied"]) {
      const res = await run(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-security-policy"), path).toMatch(/script-src 'self' 'nonce-/);
    }
  });

  it("leaves share file routes to their own stricter policy", async () => {
    const res = await run("/share/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/download");
    expect(res.headers.get("content-security-policy")).toBeNull();
  });

  it("still redirects signed-out app requests to sign-in", async () => {
    const res = await run("/payroll");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://portal.example.com/sign-in?next=%2Fpayroll");
  });
});

describe("HSTS", () => {
  afterEach(() => vi.unstubAllEnvs());

  async function pageHeaders(nodeEnv: string) {
    vi.stubEnv("NODE_ENV", nodeEnv);
    vi.resetModules();
    const { default: config } = await import("../../next.config");
    const rules = await config("phase-production-server").headers!();
    return rules.find((r) => r.source.startsWith("/((?!api/demos/frame/)"))!.headers;
  }

  it("is sent in production on every page", async () => {
    expect(await pageHeaders("production")).toContainEqual({ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" });
  });

  it("is not sent by the dev server", async () => {
    expect((await pageHeaders("development")).some((h) => h.key === "Strict-Transport-Security")).toBe(false);
  });
});
