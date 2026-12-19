import { describe, expect, it } from "vitest";
import { evaluateGoogleSignIn, normalizeEmail, type GateAllowedEmail, type GateEmployee, type GateLookups } from "@/platform/auth/gate";

const DOMAIN = "example.com";

function lookups(opts: {
  employees?: GateEmployee[];
  allowed?: (GateAllowedEmail & { revoked?: boolean })[];
  primarySubs?: Record<string, string>;
}): GateLookups {
  const emps = opts.employees ?? [];
  const allowed = opts.allowed ?? [];
  return {
    findEmployeeByWorkEmail: async (email) => emps.find((e) => e.workEmail === email) ?? null,
    findEmployeeById: async (id) => emps.find((e) => e.id === id) ?? null,
    findActiveAllowedEmail: async (email) => allowed.find((a) => a.email === email && !a.revoked) ?? null,
    findAllowedEmailBySub: async (sub) => {
      const a = allowed.find((x) => x.googleSub === sub);
      return a ? { ...a, revoked: Boolean(a.revoked) } : null;
    },
    findGoogleSubForUser: async (userId) => opts.primarySubs?.[userId] ?? null,
  };
}

const mehta: GateEmployee = { id: "e5", userId: "u5", status: "active", workEmail: "rohan.mehta@example.com" };
const lucas: GateEmployee = { id: "e12", userId: "u12", status: "active", workEmail: "lucas.moreau@example.com" };
const gone: GateEmployee = { id: "e9", userId: "u9", status: "inactive", workEmail: "former@example.com" };

describe("primary Workspace identities (AUTH-02, PITFALLS A1)", () => {
  const L = lookups({ employees: [mehta, gone] });

  it("admits a verified Workspace account with matching hd claim and a provisioned employee", async () => {
    const d = await evaluateGoogleSignIn({ sub: "g-1", email: "Rohan.Mehta@example.com", emailVerified: true, hd: "example.com" }, DOMAIN, L);
    expect(d).toMatchObject({ ok: true, kind: "primary", employeeId: "e5", userId: "u5", bindSub: true });
  });

  it("rejects the right email suffix WITHOUT an hd claim (consumer account squatting a company address)", async () => {
    const d = await evaluateGoogleSignIn({ sub: "evil", email: "rohan.mehta@example.com", emailVerified: true }, DOMAIN, L);
    expect(d).toEqual({ ok: false, reason: "hd_mismatch" });
  });

  it("rejects an hd claim for a different Workspace", async () => {
    const d = await evaluateGoogleSignIn({ sub: "x", email: "rohan.mehta@example.com", emailVerified: true, hd: "other.com" }, DOMAIN, L);
    expect(d).toEqual({ ok: false, reason: "hd_mismatch" });
  });

  it("rejects unverified emails", async () => {
    const d = await evaluateGoogleSignIn({ sub: "g-1", email: "rohan.mehta@example.com", emailVerified: false, hd: DOMAIN }, DOMAIN, L);
    expect(d).toEqual({ ok: false, reason: "email_unverified" });
    const s = await evaluateGoogleSignIn({ sub: "g-1", email: "rohan.mehta@example.com", emailVerified: "false", hd: DOMAIN }, DOMAIN, L);
    expect(s).toEqual({ ok: false, reason: "email_unverified" });
  });

  it("rejects Workspace accounts that were never provisioned (no open sign-up)", async () => {
    const d = await evaluateGoogleSignIn({ sub: "n", email: "newhire@example.com", emailVerified: true, hd: DOMAIN }, DOMAIN, L);
    expect(d).toEqual({ ok: false, reason: "not_provisioned" });
  });

  it("rejects deactivated employees (AUTH-05)", async () => {
    const d = await evaluateGoogleSignIn({ sub: "g9", email: "former@example.com", emailVerified: true, hd: DOMAIN }, DOMAIN, L);
    expect(d).toEqual({ ok: false, reason: "account_inactive" });
  });

  it("rejects a different Google sub for an already-bound work email", async () => {
    const bound = lookups({ employees: [mehta], primarySubs: { u5: "g-1" } });
    expect(await evaluateGoogleSignIn({ sub: "g-2", email: mehta.workEmail, emailVerified: true, hd: DOMAIN }, DOMAIN, bound)).toEqual({ ok: false, reason: "sub_mismatch" });
    expect(await evaluateGoogleSignIn({ sub: "g-1", email: mehta.workEmail, emailVerified: true, hd: DOMAIN }, DOMAIN, bound)).toMatchObject({ ok: true, bindSub: false });
  });

  it("missing claims are refused", async () => {
    expect(await evaluateGoogleSignIn({ sub: "", email: null, emailVerified: true }, DOMAIN, L)).toEqual({ ok: false, reason: "missing_claims" });
  });
});

describe("alternate allowlisted identities (AUTH-03, PITFALLS A2)", () => {
  const alt = { id: "a1", employeeId: "e12", email: "lucasmoreaudemo@gmail.com", googleSub: null };

  it("admits an allowlisted, verified consumer account and asks to bind its sub", async () => {
    const L = lookups({ employees: [lucas], allowed: [alt] });
    const d = await evaluateGoogleSignIn({ sub: "g-lucas", email: "Lucas.Moreau.DEMO@gmail.com", emailVerified: true }, DOMAIN, L);
    expect(d).toMatchObject({ ok: true, kind: "alternate", employeeId: "e12", bindSub: true, allowedEmailId: "a1", canonicalEmail: lucas.workEmail });
  });

  it("normalizes gmail dots and googlemail.com but keeps +tags exact", () => {
    expect(normalizeEmail("Lucas.Moreau.DEMO@googlemail.com")).toBe("lucasmoreaudemo@gmail.com");
    expect(normalizeEmail("o.f+work@gmail.com")).toBe("of+work@gmail.com");
    expect(normalizeEmail("First.Last@Example.com")).toBe("first.last@example.com");
  });

  it("refuses non-allowlisted consumer accounts", async () => {
    const L = lookups({ employees: [lucas], allowed: [alt] });
    expect(await evaluateGoogleSignIn({ sub: "x", email: "someone@gmail.com", emailVerified: true }, DOMAIN, L)).toEqual({ ok: false, reason: "not_allowlisted" });
  });

  it("refuses an allowlisted email presented by a different Google account once bound", async () => {
    const L = lookups({ employees: [lucas], allowed: [{ ...alt, email: "lucasmoreaudemo@gmail.com", googleSub: "g-lucas" }] });
    expect(await evaluateGoogleSignIn({ sub: "g-attacker", email: "lucasmoreaudemo@gmail.com", emailVerified: true }, DOMAIN, L)).toEqual({ ok: false, reason: "sub_mismatch" });
  });

  it("authenticates a bound alternate by sub, and refuses it once revoked", async () => {
    const bound = { ...alt, googleSub: "g-lucas" };
    const ok = await evaluateGoogleSignIn({ sub: "g-lucas", email: "renamed@gmail.com", emailVerified: true }, DOMAIN, lookups({ employees: [lucas], allowed: [bound] }));
    expect(ok).toMatchObject({ ok: true, kind: "alternate", bindSub: false });
    const revoked = await evaluateGoogleSignIn({ sub: "g-lucas", email: "lucasmoreaudemo@gmail.com", emailVerified: true }, DOMAIN, lookups({ employees: [lucas], allowed: [{ ...bound, revoked: true }] }));
    expect(revoked).toEqual({ ok: false, reason: "allowlist_revoked" });
  });

  it("refuses unverified alternates and alternates of inactive employees", async () => {
    const L = lookups({ employees: [{ ...lucas, status: "inactive" }], allowed: [{ ...alt, email: "lucasmoreaudemo@gmail.com" }] });
    expect(await evaluateGoogleSignIn({ sub: "g", email: "lucasmoreaudemo@gmail.com", emailVerified: false }, DOMAIN, L)).toEqual({ ok: false, reason: "email_unverified" });
    expect(await evaluateGoogleSignIn({ sub: "g", email: "lucasmoreaudemo@gmail.com", emailVerified: true }, DOMAIN, L)).toEqual({ ok: false, reason: "account_inactive" });
  });
});
