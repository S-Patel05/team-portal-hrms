import { describe, expect, it } from "vitest";
import { evaluateGoogleSignIn, isBootstrapEmail, parseBootstrapEmails, type GateEmployee, type GateLookups } from "@/platform/auth/gate";
import { SEED_EMPLOYEES } from "@/platform/seed/base";

const DOMAIN = "example.com";
const BOOT = "ravi@example.com";

function lookups(employees: GateEmployee[] = []): GateLookups {
  return {
    findEmployeeByWorkEmail: async (email) => employees.find((e) => e.workEmail === email) ?? null,
    findEmployeeById: async (id) => employees.find((e) => e.id === id) ?? null,
    findActiveAllowedEmail: async () => null,
    findAllowedEmailBySub: async () => null,
    findGoogleSubForUser: async () => null,
  };
}

const opts = { bootstrapSuperAdminEmail: BOOT };
const claims = (email: string, extra: Partial<{ hd: string | null; emailVerified: boolean | string }> = {}) => ({
  sub: "g-ravi",
  email,
  emailVerified: extra.emailVerified ?? true,
  hd: extra.hd === undefined ? DOMAIN : extra.hd,
});

describe("bootstrap Super Admin eligibility (PITFALLS A3)", () => {
  it("asks for provisioning on a verified Workspace sign-in of exactly the configured address", async () => {
    const d = await evaluateGoogleSignIn(claims(BOOT), DOMAIN, lookups(), opts);
    expect(d).toEqual({ ok: true, kind: "bootstrap_provision", email: BOOT, owner: true, position: 0, ownerEmail: BOOT, existingEmployeeId: null });
  });

  it("matches case-insensitively", async () => {
    const d = await evaluateGoogleSignIn(claims("RAVI@Example.com", { hd: "EXAMPLE.COM" }), DOMAIN, lookups(), opts);
    expect(d).toMatchObject({ ok: true, kind: "bootstrap_provision", email: BOOT });
  });

  it("does nothing when the variable is unset", async () => {
    expect(await evaluateGoogleSignIn(claims(BOOT), DOMAIN, lookups(), {})).toEqual({ ok: false, reason: "not_provisioned" });
    expect(await evaluateGoogleSignIn(claims(BOOT), DOMAIN, lookups())).toEqual({ ok: false, reason: "not_provisioned" });
  });

  it("rejects email_verified=false", async () => {
    expect(await evaluateGoogleSignIn(claims(BOOT, { emailVerified: false }), DOMAIN, lookups(), opts)).toEqual({ ok: false, reason: "email_unverified" });
    expect(await evaluateGoogleSignIn(claims(BOOT, { emailVerified: "false" }), DOMAIN, lookups(), opts)).toEqual({ ok: false, reason: "email_unverified" });
  });

  it("rejects a missing or different hd claim", async () => {
    expect(await evaluateGoogleSignIn(claims(BOOT, { hd: null }), DOMAIN, lookups(), opts)).toEqual({ ok: false, reason: "hd_mismatch" });
    expect(await evaluateGoogleSignIn(claims(BOOT, { hd: "other.com" }), DOMAIN, lookups(), opts)).toEqual({ ok: false, reason: "hd_mismatch" });
  });

  it("rejects near-miss addresses (plus tags, dots, other domains)", async () => {
    for (const email of ["ravi+x@example.com", "r.avi@example.com", "ravi2@example.com", " ravix@example.com"]) {
      expect(await evaluateGoogleSignIn(claims(email), DOMAIN, lookups(), opts)).toEqual({ ok: false, reason: "not_provisioned" });
    }
    for (const email of ["ravi@example.co", "ravi@gmail.com", "ravi@example.com.evil.io"]) {
      const d = await evaluateGoogleSignIn(claims(email, { hd: null }), DOMAIN, lookups(), opts);
      expect(d.ok).toBe(false);
    }
  });

  it("never applies to alternate (non-domain) addresses, even if configured as one", async () => {
    const d = await evaluateGoogleSignIn(claims("boss@gmail.com", { hd: null }), DOMAIN, lookups(), { bootstrapSuperAdminEmail: "boss@gmail.com" });
    expect(d).toEqual({ ok: false, reason: "not_allowlisted" });
  });

  it("does not re-provision or escalate an existing employee; flags the kept role", async () => {
    const ravi: GateEmployee = { id: "e15", userId: "u15", status: "active", workEmail: BOOT, role: "manager" };
    const d = await evaluateGoogleSignIn(claims(BOOT), DOMAIN, lookups([ravi]), opts);
    expect(d).toMatchObject({ ok: true, kind: "primary", employeeId: "e15", userId: "u15", bootstrapRoleKept: "manager" });
    const sa = await evaluateGoogleSignIn(claims(BOOT), DOMAIN, lookups([{ ...ravi, role: "super_admin" }]), opts);
    expect(sa).not.toHaveProperty("bootstrapRoleKept");
  });

  it("refuses an inactive employee holding the address", async () => {
    const off: GateEmployee = { id: "e15", userId: null, status: "inactive", workEmail: BOOT, role: "employee" };
    expect(await evaluateGoogleSignIn(claims(BOOT), DOMAIN, lookups([off]), opts)).toEqual({ ok: false, reason: "account_inactive" });
  });

  it("isBootstrapEmail is exact", () => {
    expect(isBootstrapEmail("Ravi@Example.com", BOOT)).toBe(true);
    expect(isBootstrapEmail("ravi+x@example.com", BOOT)).toBe(false);
    expect(isBootstrapEmail(BOOT, "")).toBe(false);
    expect(isBootstrapEmail(BOOT, null)).toBe(false);
  });
});

const MORGAN = "morgan@example.com";
const list = (raw: string) => ({ bootstrapSuperAdminEmails: parseBootstrapEmails(raw) });

describe("BOOTSTRAP_SUPER_ADMIN_EMAILS list (BUILD-CONTRACT §10)", () => {
  it("parses a comma-separated list, lowercased and de-duplicated, first = Owner", () => {
    expect(parseBootstrapEmails(" Morgan@Example.com , ravi@example.com,morgan@example.com ")).toEqual([MORGAN, BOOT]);
    expect(parseBootstrapEmails("morgan@example.com,")).toEqual([MORGAN]);
  });

  it("falls back to the single-address alias only when the list is unset", () => {
    expect(parseBootstrapEmails(undefined, BOOT)).toEqual([BOOT]);
    expect(parseBootstrapEmails("", BOOT)).toEqual([BOOT]);
    expect(parseBootstrapEmails(MORGAN, BOOT)).toEqual([MORGAN]);
  });

  it("is inert when unset or malformed (any bad entry disables the whole list)", () => {
    expect(parseBootstrapEmails(undefined)).toEqual([]);
    expect(parseBootstrapEmails("   ")).toEqual([]);
    for (const bad of ["morgan", "morgan@", "Morgan <morgan@example.com>", "morgan+admin@example.com", "morgan@example.com;ravi@example.com", `${MORGAN},not-an-email`, "a b@example.com"]) {
      expect(parseBootstrapEmails(bad)).toEqual([]);
    }
    expect(parseBootstrapEmails(undefined, "ravi+x@example.com")).toEqual([]);
  });

  it("each listed address may provision; only the first is flagged Owner", async () => {
    const o = list(`${MORGAN},${BOOT}`);
    expect(await evaluateGoogleSignIn({ ...claims(MORGAN), sub: "g-morgan" }, DOMAIN, lookups(), o)).toEqual({ ok: true, kind: "bootstrap_provision", email: MORGAN, owner: true, position: 0, ownerEmail: MORGAN, existingEmployeeId: null });
    expect(await evaluateGoogleSignIn(claims(BOOT), DOMAIN, lookups(), o)).toEqual({ ok: true, kind: "bootstrap_provision", email: BOOT, owner: false, position: 1, ownerEmail: MORGAN, existingEmployeeId: null });
  });

  it("keeps every gate rule for list members (verified, hd, exact match, no escalation)", async () => {
    const o = list(`${MORGAN},${BOOT}`);
    expect(await evaluateGoogleSignIn(claims(BOOT, { emailVerified: false }), DOMAIN, lookups(), o)).toEqual({ ok: false, reason: "email_unverified" });
    expect(await evaluateGoogleSignIn(claims(BOOT, { hd: null }), DOMAIN, lookups(), o)).toEqual({ ok: false, reason: "hd_mismatch" });
    expect(await evaluateGoogleSignIn(claims("ravi+x@example.com"), DOMAIN, lookups(), o)).toEqual({ ok: false, reason: "not_provisioned" });
    expect(await evaluateGoogleSignIn(claims("m.arc@example.com"), DOMAIN, lookups(), o)).toEqual({ ok: false, reason: "not_provisioned" });
    const existing: GateEmployee = { id: "e2", userId: "u2", status: "active", workEmail: BOOT, role: "employee" };
    expect(await evaluateGoogleSignIn(claims(BOOT), DOMAIN, lookups([existing]), o)).toMatchObject({ ok: true, kind: "primary", bootstrapRoleKept: "employee" });
  });

  it("a malformed list provisions nobody", async () => {
    expect(await evaluateGoogleSignIn(claims(BOOT), DOMAIN, lookups(), list(`${MORGAN},ravi+x@example.com`))).toEqual({ ok: false, reason: "not_provisioned" });
  });

  it("isBootstrapEmail accepts a list", () => {
    expect(isBootstrapEmail("RAVI@example.com", [MORGAN, BOOT])).toBe(true);
    expect(isBootstrapEmail("nora@example.com", [MORGAN, BOOT])).toBe(false);
    expect(isBootstrapEmail(BOOT, [])).toBe(false);
  });
});

describe("dev seed (BUILD-CONTRACT §9, §10)", () => {
  it("Rohan Mehta is EMP-002, works as Ravi M (ravi@), Super Admin reporting to Morgan; no separate Ravi", () => {
    const mehta = SEED_EMPLOYEES.filter((s) => s.first === "Rohan" && s.last === "Mehta");
    expect(mehta).toHaveLength(1);
    expect(mehta[0]).toMatchObject({
      code: "EMP-002",
      work: "Ravi M",
      email: BOOT,
      role: "super_admin",
      designation: "Senior Full-Stack Engineer",
      department: "Technical Delivery",
      tz: "Asia/Karachi",
      joined: "2026-01-01",
      manager: "EMP-001",
    });
    expect(mehta[0].bank?.name).toBe("Riverstone Bank");
    expect(SEED_EMPLOYEES.filter((s) => s.email === BOOT)).toHaveLength(1);
    expect(SEED_EMPLOYEES.some((s) => s.first === "Ravi")).toBe(false);
    expect(SEED_EMPLOYEES.some((s) => s.email === "rohan.mehta@example.com")).toBe(false);
  });

  it("Morgan is EMP-001 Super Admin; Nora (admin) is EMP-005; codes are unique", () => {
    expect(SEED_EMPLOYEES.find((s) => s.code === "EMP-001")).toMatchObject({ first: "Morgan", last: "Hale", role: "super_admin", designation: "Founder", tz: "America/New_York" });
    expect(SEED_EMPLOYEES.find((s) => s.code === "EMP-005")).toMatchObject({ first: "Nora", last: "Castillo", role: "admin" });
    const codes = SEED_EMPLOYEES.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).not.toContain("EMP-014"); // owned by the org seed's new joiner
    expect(codes).not.toContain("EMP-015");
  });

  it("some Pakistan staff work under pseudonyms; US staff use legal names", () => {
    const pseudonymous = SEED_EMPLOYEES.filter((s) => s.work);
    expect(pseudonymous.length).toBeGreaterThanOrEqual(3);
    expect(pseudonymous.every((s) => s.country === "Pakistan")).toBe(true);
    expect(SEED_EMPLOYEES.filter((s) => s.country === "United States").every((s) => !s.work)).toBe(true);
  });
});
