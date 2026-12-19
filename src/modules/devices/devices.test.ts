/**
 * Connected devices: pure rules (EXT-01, EXT-02, EXT-10). Token format and hashing, PKCE
 * (RFC 7636 vector), allowed extension ids and origins, device labels, scopes → permissions,
 * the scope clamp (no pricing, payroll, people management… whatever the role) and rate limits.
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXT_DEV_EXTENSION_ID, EXT_SCOPES, EXT_TOKEN_PREFIX } from "@/contracts/ext";
import type { Actor } from "@/platform/authz/actor";
import { PERMISSIONS, ROLE_PERMISSIONS, type Permission, type Scope } from "@/platform/authz/permissions";
import { can } from "@/platform/authz/policy";
import { extensionDevIdProblem, resetEnvCache } from "@/platform/env";
import { canSeeLegalName } from "@/modules/org/legal-name";
import {
  CONNECT_FRESH_SIGN_IN_MS,
  cleanLabel,
  deviceLabelFromUserAgent,
  extensionIdFromOrigin,
  isAllowedExtensionId,
  isAllowedOrigin,
  parseExtensionIds,
  resolveDeviceLabel,
  sessionFreshForConnect,
} from "./config";
import { EXT_LIMITS, hit, peek, resetExtRateLimits } from "./rate-limit";
import { NEVER_EXTENSION_PERMISSIONS, SCOPE_PERMISSIONS, clampToScopes, grantHasScope, parseScopes, permissionsForScopes } from "./scopes";
import { bearerToken, hashToken, mintToken, pkceChallenge, tokenKind, verifyPkce } from "./tokens";

const EXT_A = "abcdefghijklmnopabcdefghijklmnop";
const EXT_B = "ponmlkjihgfedcbaponmlkjihgfedcba";

function actorWith(role: keyof typeof ROLE_PERMISSIONS, overrides: Partial<Actor> = {}): Actor {
  return {
    kind: "user",
    userId: "00000000-0000-7000-8000-0000000000aa",
    sessionId: "00000000-0000-7000-8000-0000000000bb",
    employeeId: "00000000-0000-7000-8000-0000000000cc",
    employeeCode: "EMP-002",
    name: "Ravi M",
    email: "ravi@example.com",
    role,
    timezone: "Asia/Karachi",
    image: null,
    permissions: new Map(Object.entries(ROLE_PERMISSIONS[role]) as [Permission, Scope][]),
    teamIds: [],
    ledTeamIds: [],
    teamScopeEmployeeIds: new Set(),
    readOnly: false,
    impersonator: null,
    ...overrides,
  };
}

describe("tokens", () => {
  it("mints prefixed 256-bit tokens and stores only a domain-separated hash", () => {
    for (const kind of ["access", "refresh", "code"] as const) {
      const { token, hash } = mintToken(kind);
      expect(token.startsWith(EXT_TOKEN_PREFIX[kind])).toBe(true);
      expect(token.slice(EXT_TOKEN_PREFIX[kind].length)).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(tokenKind(token)).toBe(kind);
      expect(hash).toBe(hashToken(token));
      expect(hash).not.toBe(createHash("sha256").update(token).digest("hex"));
      expect(hash).not.toContain(token.slice(7));
    }
    expect(mintToken("access").token).not.toBe(mintToken("access").token);
  });

  it("recognises only well-formed portal tokens (never a Better Auth session token)", () => {
    expect(tokenKind("kwx_at_short")).toBeNull();
    expect(tokenKind(`kwx_xx_${"a".repeat(43)}`)).toBeNull();
    expect(tokenKind(`kwx_at_${"a".repeat(44)}`)).toBeNull();
    expect(tokenKind("Kd8s2jF0aJ8dk2l3m4n5o6p7q8r9s0t1.Zm9vYmFy")).toBeNull();
    expect(tokenKind("")).toBeNull();
  });

  it("verifies PKCE S256 with the RFC 7636 appendix B vector", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    expect(pkceChallenge(verifier)).toBe(challenge);
    expect(verifyPkce(verifier, challenge)).toBe(true);
    expect(verifyPkce(`${verifier.slice(0, -1)}x`, challenge)).toBe(false);
    expect(verifyPkce("too-short", pkceChallenge("too-short"))).toBe(false);
    expect(verifyPkce(`${verifier}!`, challenge)).toBe(false);
    expect(verifyPkce(verifier, challenge.slice(1))).toBe(false);
  });

  it("parses only a Bearer authorization header", () => {
    expect(bearerToken("Bearer abc")).toBe("abc");
    expect(bearerToken("bearer   abc  ")).toBe("abc");
    expect(bearerToken("Basic abc")).toBeNull();
    expect(bearerToken("Bearer a b")).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });
});

describe("allowed extensions (EXTENSION_IDS)", () => {
  const saved = process.env.EXTENSION_IDS;
  beforeEach(() => {
    process.env.EXTENSION_IDS = ` ${EXT_A.toUpperCase()}, not-an-id;${EXT_A}  ${EXT_B}`;
    resetEnvCache();
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.EXTENSION_IDS;
    else process.env.EXTENSION_IDS = saved;
    resetEnvCache();
  });

  it("parses ids leniently and drops anything malformed", () => {
    expect(parseExtensionIds(process.env.EXTENSION_IDS)).toEqual([EXT_A, EXT_B]);
    expect(parseExtensionIds("")).toEqual([]);
    expect(parseExtensionIds("*")).toEqual([]);
    expect(parseExtensionIds("abcdefghijklmnopabcdefghijklmnoq")).toEqual([]); // q is not a–p
  });

  it("answers only exact chrome-extension origins of allowed ids", () => {
    expect(isAllowedExtensionId(EXT_A)).toBe(true);
    expect(isAllowedExtensionId("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toBe(false);
    expect(extensionIdFromOrigin(`chrome-extension://${EXT_B}`)).toBe(EXT_B);
    expect(isAllowedOrigin(`chrome-extension://${EXT_B}`)).toBe(true);
    expect(isAllowedOrigin(`chrome-extension://${EXT_B}/`)).toBe(false);
    expect(isAllowedOrigin(`https://${EXT_B}.example.com`)).toBe(false);
    expect(isAllowedOrigin("http://localhost:3000")).toBe(false);
    expect(isAllowedOrigin(null)).toBe(false);
  });

  it("with no ids configured, nothing can connect", () => {
    process.env.EXTENSION_IDS = "";
    resetEnvCache();
    expect(isAllowedExtensionId(EXT_A)).toBe(false);
    expect(isAllowedOrigin(`chrome-extension://${EXT_A}`)).toBe(false);
  });
});

describe("device labels", () => {
  it("derives a plain label from the browser", () => {
    expect(deviceLabelFromUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")).toBe("Chrome on Windows");
    expect(deviceLabelFromUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Edge on macOS");
    expect(deviceLabelFromUserAgent("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/131.0")).toBe("Chrome on ChromeOS");
    expect(deviceLabelFromUserAgent(null)).toBe("Chrome");
  });

  it("cleans a label the extension sends (controls, bidi overrides, length)", () => {
    expect(cleanLabel("  Work\u202eswodniW\u202c laptop\n")).toBe("Work swodniW laptop");
    expect(cleanLabel("x".repeat(200))).toHaveLength(60);
    expect(resolveDeviceLabel("  ", "Mozilla/5.0 (Windows NT 10.0) Chrome/1")).toBe("Chrome on Windows");
    expect(resolveDeviceLabel("Office PC", null)).toBe("Office PC");
  });
});

describe("scopes (EXT-10)", () => {
  it("no scope maps to a permission an extension may never hold", () => {
    const reachable = permissionsForScopes(EXT_SCOPES);
    for (const p of NEVER_EXTENSION_PERMISSIONS) expect(reachable.has(p), p).toBe(false);
    for (const p of reachable) expect(PERMISSIONS).toContain(p);
    for (const p of reachable) expect(p.startsWith("pricing.") || p.startsWith("payroll.") || p.startsWith("compensation.") || p.startsWith("finance.") || p.startsWith("vault.")).toBe(false);
    expect(Object.keys(SCOPE_PERMISSIONS).sort()).toEqual([...EXT_SCOPES].sort());
  });

  it("parses requested scopes: unknown names dropped, fixed order, all when empty", () => {
    expect(parseScopes("leave tasks bogus tasks")).toEqual(["tasks", "leave"]);
    expect(parseScopes(null)).toEqual([...EXT_SCOPES]);
    expect(parseScopes(" ")).toEqual([...EXT_SCOPES]);
    expect(parseScopes("pricing payroll")).toEqual([]);
  });

  it("clamps a Super Admin to the connection's scopes: no pricing, no payroll, no legal names", () => {
    const owner = actorWith("super_admin", { impersonator: null });
    const clamped = clampToScopes(owner, { id: "g1", scopes: [...EXT_SCOPES] });
    expect(clamped.via).toEqual({ kind: "extension", grantId: "g1", scopes: [...EXT_SCOPES] });
    expect(clamped.sessionId).toBeNull();
    expect(clamped.readOnly).toBe(false);
    for (const p of ["pricing.view", "payroll.approve", "compensation.view", "people.manage", "impersonate", "vault.manage", "settings.manage", "roles.manage", "finance.view", "tasks.assign"] as const) {
      expect(can(clamped, p), p).toBe(false);
    }
    expect(can(clamped, "attendance.self")).toBe(true);
    expect(can(clamped, "leave.approve")).toBe(true);
    // The portal actor sees legal names; the same person through the extension never does.
    expect(canSeeLegalName(owner)).toBe(true);
    expect(canSeeLegalName(clamped)).toBe(false);
    expect(canSeeLegalName(clamped, clamped.employeeId)).toBe(false);
  });

  it("a scope never adds a right the person lacks", () => {
    const employee = actorWith("employee");
    const clamped = clampToScopes(employee, { id: "g2", scopes: ["approvals", "tasks"] });
    expect(can(clamped, "leave.approve")).toBe(false);
    expect(can(clamped, "tasks.self")).toBe(true);
    expect(can(clamped, "attendance.self")).toBe(false); // not in this connection's scopes
    expect(grantHasScope({ scopes: ["tasks"] }, "tasks")).toBe(true);
    expect(grantHasScope({ scopes: ["tasks"] }, "leave")).toBe(false);
  });
});

describe("rate limits", () => {
  beforeEach(() => resetExtRateLimits());
  it("counts per key and reports the wait once over the limit", () => {
    const { max } = EXT_LIMITS.connectEmployee;
    for (let i = 0; i < max; i += 1) expect(hit("connectEmployee", "e1")).toBeNull();
    const wait = hit("connectEmployee", "e1");
    expect(wait).toBeGreaterThan(0);
    expect(hit("connectEmployee", "e2")).toBeNull();
  });
});

describe("rate limits: unknown client IPs and peeking", () => {
  beforeEach(() => resetExtRateLimits());
  it("never pools unknown (null) client IPs into one shared bucket", () => {
    for (let i = 0; i < EXT_LIMITS.tokenIp.max * 3; i += 1) expect(hit("tokenIp", null)).toBeNull();
    expect(peek("badTokenIp", null)).toBeNull();
  });
  it("peek reports an exhausted bucket without counting a hit", () => {
    const { max } = EXT_LIMITS.badTokenIp;
    expect(peek("badTokenIp", "203.0.113.7")).toBeNull();
    for (let i = 0; i < max; i += 1) hit("badTokenIp", "203.0.113.7");
    expect(peek("badTokenIp", "203.0.113.7")).toBeGreaterThan(0);
    expect(peek("badTokenIp", "198.51.100.1")).toBeNull();
  });
});

describe("Connect needs a recent sign-in", () => {
  it("is fresh up to CONNECT_FRESH_SIGN_IN_MS, stale after, and stale when unknown", () => {
    const now = new Date("2026-11-25T10:00:00Z");
    expect(sessionFreshForConnect(new Date(now.getTime() - 60_000), now)).toBe(true);
    expect(sessionFreshForConnect(new Date(now.getTime() - CONNECT_FRESH_SIGN_IN_MS), now)).toBe(true);
    expect(sessionFreshForConnect(new Date(now.getTime() - CONNECT_FRESH_SIGN_IN_MS - 1), now)).toBe(false);
    expect(sessionFreshForConnect(null, now)).toBe(false);
    expect(sessionFreshForConnect(new Date("nonsense"), now)).toBe(false);
  });
});

describe("the development extension id", () => {
  it("matches the dev build's committed key (extension/build/flavor.ts)", async () => {
    const flavor = await import("../../../extension/build/flavor");
    expect(EXT_DEV_EXTENSION_ID).toBe(flavor.DEV_EXTENSION_ID);
  });
  it("a production deployment refuses it in EXTENSION_IDS unless EXT_ALLOW_DEV_ID is set", () => {
    const prod = { NODE_ENV: "production" as const, APP_URL: "https://portal.example.com", EXT_ALLOW_DEV_ID: false };
    expect(extensionDevIdProblem({ ...prod, EXTENSION_IDS: `${EXT_A}, ${EXT_DEV_EXTENSION_ID}` })).toMatch(/development build/);
    expect(extensionDevIdProblem({ ...prod, EXTENSION_IDS: EXT_DEV_EXTENSION_ID.toUpperCase() })).toMatch(/development build/);
    expect(extensionDevIdProblem({ ...prod, EXTENSION_IDS: EXT_A })).toBeNull();
    expect(extensionDevIdProblem({ ...prod, EXTENSION_IDS: EXT_DEV_EXTENSION_ID, EXT_ALLOW_DEV_ID: true })).toBeNull();
    // A production build tried on this computer, and development, may use it.
    expect(extensionDevIdProblem({ ...prod, APP_URL: "http://localhost:3943", EXTENSION_IDS: EXT_DEV_EXTENSION_ID })).toBeNull();
    expect(extensionDevIdProblem({ ...prod, NODE_ENV: "development", EXTENSION_IDS: EXT_DEV_EXTENSION_ID })).toBeNull();
  });
});
