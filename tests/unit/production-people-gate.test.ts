/**
 * Production setup accounts (`pnpm db:setup:production`): parsed from the SETUP_* variables
 * (no person is hard-coded), with every missing or invalid variable named at once; and the
 * records the setup creates are admitted by the Google sign-in gate on the primary Workspace
 * path, map to their own employee and user, and nobody else is admitted.
 */
import { describe, expect, it } from "vitest";
import { evaluateGoogleSignIn, parseBootstrapEmails, type GateEmployee, type GateLookups } from "@/platform/auth/gate";
import { parseProductionSetupEnv, parseSuperAdminList, ProductionSetupConfigError, productionEmails, productionOwnerEmail } from "@/platform/seed/production-people";

const DOMAIN = "example.com";
const NOW = new Date("2026-11-26T12:00:00Z");
const ENV = {
  SETUP_ORG_NAME: "Example Co",
  SETUP_ORG_DOMAIN: "https://Example.com/",
  SETUP_OWNER_EMAIL: "Morgan@example.com",
  SETUP_OWNER_NAME: "Morgan Hale",
  SETUP_SUPERADMIN_EMAILS: 'Rohan Mehta <rohan@example.com>, "Grace Liu" <grace@example.com>',
};
const plan = parseProductionSetupEnv(ENV, NOW);

/** What the setup writes: one active employee + one user per person. */
function lookups(): GateLookups & { rows: GateEmployee[] } {
  const rows: GateEmployee[] = plan.people.map((p, i) => ({ id: `emp-${i + 1}`, userId: `user-${i + 1}`, status: "active", workEmail: p.email, role: "super_admin" }));
  return {
    rows,
    findEmployeeByWorkEmail: async (email) => rows.find((r) => r.workEmail === email) ?? null,
    findEmployeeById: async (id) => rows.find((r) => r.id === id) ?? null,
    findActiveAllowedEmail: async () => null,
    findAllowedEmailBySub: async () => null,
    findGoogleSubForUser: async () => null,
  };
}

function problems(env: Record<string, string | undefined>): string[] {
  try {
    parseProductionSetupEnv(env, NOW);
  } catch (e) {
    expect(e).toBeInstanceOf(ProductionSetupConfigError);
    return (e as ProductionSetupConfigError).problems;
  }
  return [];
}

describe("production setup accounts", () => {
  it("come from the SETUP_* variables: the Owner first, then the listed Super Admins", () => {
    expect(plan.org).toEqual({ name: "Example Co", legalName: "Example Co", domain: "example.com", timezone: "UTC", timeZones: [], holidayCalendars: ["US"] });
    expect(productionEmails(plan)).toEqual(["morgan@example.com", "rohan@example.com", "grace@example.com"]);
    expect(productionOwnerEmail(plan)).toBe("morgan@example.com");
    expect(plan.people.map((p) => [p.code, p.firstName, p.lastName, p.workName, p.owner, p.manager, p.joined])).toEqual([
      ["EMP-001", "Morgan", "Hale", null, true, null, "2026-11-26"],
      ["EMP-002", "Rohan", "Mehta", null, false, "EMP-001", "2026-11-26"],
      ["EMP-003", "Grace", "Liu", null, false, "EMP-001", "2026-11-26"],
    ]);
    expect(plan.people[0].designation).toBe("Owner");
    // The same list in the same order as BOOTSTRAP_SUPER_ADMIN_EMAILS would give (first = Owner).
    expect(parseBootstrapEmails("morgan@example.com,rohan@example.com,grace@example.com")).toEqual(productionEmails(plan));
  });

  it("keeps the shown name as the work name when the legal name differs", () => {
    const p = parseProductionSetupEnv({ ...ENV, SETUP_SUPERADMIN_EMAILS: "", SETUP_OWNER_LEGAL_NAME: "Morgan Avery Hale", SETUP_OWNER_TITLE: "Founder", SETUP_TIMEZONE: "Europe/London", SETUP_HOLIDAY_CALENDARS: "none", SETUP_ORG_LEGAL_NAME: "Example Co Ltd" }, NOW);
    expect(p.people).toHaveLength(1);
    expect(p.people[0]).toMatchObject({ firstName: "Morgan", lastName: "Avery Hale", workName: "Morgan Hale", designation: "Founder", timezone: "Europe/London" });
    expect(p.org).toMatchObject({ legalName: "Example Co Ltd", timezone: "Europe/London", holidayCalendars: [] });
  });

  it("names every missing or invalid variable at once", () => {
    expect(problems({})).toEqual([
      expect.stringMatching(/^SETUP_ORG_NAME is missing/),
      expect.stringMatching(/^SETUP_ORG_DOMAIN is missing/),
      expect.stringMatching(/^SETUP_OWNER_EMAIL is missing/),
      expect.stringMatching(/^SETUP_OWNER_NAME is missing/),
    ]);
    const bad = problems({ ...ENV, SETUP_OWNER_NAME: "Morgan", SETUP_TIMEZONE: "Mars/Base", SETUP_SUPERADMIN_EMAILS: "rohan@example.com, Ann Lee <ann@other.org>, Bo Kim <morgan@example.com>" });
    expect(bad.join("\n")).toMatch(/SETUP_TIMEZONE "Mars\/Base"/);
    expect(bad.join("\n")).toMatch(/SETUP_OWNER_NAME "Morgan" needs a first and a last name/);
    expect(bad.join("\n")).toMatch(/"rohan@example.com" is not in the form Name <email>/);
    expect(bad.join("\n")).toMatch(/"ann@other.org" is not on example.com/);
    expect(problems({ ...ENV, SETUP_ORG_DOMAIN: "not a domain" }).join("\n")).toMatch(/not a bare domain/);
    expect(problems({ ...ENV, SETUP_SUPERADMIN_EMAILS: "Morgan Two <morgan@example.com>" }).join("\n")).toMatch(/listed twice/);
  });

  it("parses Name <email> lists", () => {
    expect(parseSuperAdminList(' A B <a@x.co> ,"C D" <C@X.co>')).toEqual({ entries: [{ name: "A B", email: "a@x.co" }, { name: "C D", email: "c@x.co" }], problems: [] });
    expect(parseSuperAdminList(undefined)).toEqual({ entries: [], problems: [] });
  });

  it.each(plan.people.map((p, i) => [p.email, i] as const))("Google sign-in as %s maps to their own record", async (email: string, i: number) => {
    const l = lookups();
    for (const options of [{}, { bootstrapSuperAdminEmails: productionEmails(plan) }]) {
      const d = await evaluateGoogleSignIn({ sub: `sub-${i}`, email, emailVerified: true, hd: DOMAIN }, DOMAIN, l, options);
      expect(d).toEqual({ ok: true, kind: "primary", employeeId: l.rows[i].id, userId: l.rows[i].userId, bindSub: true, allowedEmailId: null, canonicalEmail: email });
    }
  });

  it("refuses everyone else and unverified or non-Workspace identities", async () => {
    const l = lookups();
    const owner = productionOwnerEmail(plan);
    expect(await evaluateGoogleSignIn({ sub: "s", email: "ivy@example.com", emailVerified: true, hd: DOMAIN }, DOMAIN, l)).toEqual({ ok: false, reason: "not_provisioned" });
    expect(await evaluateGoogleSignIn({ sub: "s", email: owner, emailVerified: false, hd: DOMAIN }, DOMAIN, l)).toEqual({ ok: false, reason: "email_unverified" });
    expect(await evaluateGoogleSignIn({ sub: "s", email: owner, emailVerified: true, hd: null }, DOMAIN, l)).toEqual({ ok: false, reason: "hd_mismatch" });
    expect(await evaluateGoogleSignIn({ sub: "s", email: "morgan.hale@gmail.com", emailVerified: true }, DOMAIN, l)).toEqual({ ok: false, reason: "not_allowlisted" });
  });
});
