import { describe, expect, it } from "vitest";
import { assertCanAssignRole, assertOutranks, outranks, permissionsNotHeld } from "@/platform/authz/escalation";
import { ROLES, ROLE_PERMISSIONS } from "@/platform/authz/permissions";
import { SESSION_ABSOLUTE_LIFETIME_MS, SESSION_IDLE_SECONDS, sessionPastAbsoluteLifetime } from "@/platform/auth/session-policy";
import { fakeActor } from "../helpers/actor";

describe("rank guard", () => {
  it("non-Super-Admins act only on people ranked strictly below them", () => {
    const admin = fakeActor("admin");
    expect(outranks(admin, "manager")).toBe(true);
    expect(outranks(admin, "employee")).toBe(true);
    expect(outranks(admin, "admin")).toBe(false);
    expect(outranks(admin, "super_admin")).toBe(false);
    expect(outranks(fakeActor("manager"), "manager")).toBe(false);
    expect(() => assertOutranks(admin, { role: "admin" })).toThrow(/ranked above/);
    expect(() => assertOutranks(admin, { role: "team_lead" })).not.toThrow();
  });

  it("Super Admins and the system actor are exempt", () => {
    for (const role of ROLES) expect(outranks(fakeActor("super_admin"), role)).toBe(true);
    expect(outranks({ role: "employee", kind: "system" }, "super_admin")).toBe(true);
  });

  it("unknown roles never pass", () => {
    expect(outranks(fakeActor("admin"), "owner")).toBe(false);
  });
});

describe("only hand out what you hold (RBAC-03)", () => {
  it("an Admin lacks pricing.view and other access the Manager role carries", () => {
    expect(permissionsNotHeld(fakeActor("admin"), ROLE_PERMISSIONS.manager).sort()).toEqual(["changes.approve", "pricing.view", "specs.baseline"]);
    expect(() => assertCanAssignRole(fakeActor("admin"), "manager")).toThrow(/pricing\.view/);
    expect(() => assertCanAssignRole(fakeActor("admin"), "team_lead")).not.toThrow();
    expect(() => assertCanAssignRole(fakeActor("admin"), "employee")).not.toThrow();
  });

  it("an Admin granted the missing access may assign Manager", () => {
    const admin = fakeActor("admin", {
      overrides: (["pricing.view", "specs.baseline", "changes.approve"] as const).map((permission) => ({ permission, effect: "grant" as const, scope: "org" as const, expiresAt: null })),
    });
    expect(() => assertCanAssignRole(admin, "manager")).not.toThrow();
  });

  it("a narrower scope than the target's counts as not held", () => {
    const lead = fakeActor("team_lead");
    expect(permissionsNotHeld(lead, new Map([["leave.approve", "org"]]))).toEqual(["leave.approve"]);
    expect(permissionsNotHeld(lead, new Map([["leave.approve", "team"]]))).toEqual([]);
  });

  it("a Super Admin holds everything for this purpose", () => {
    expect(permissionsNotHeld(fakeActor("super_admin"), ROLE_PERMISSIONS.super_admin)).toEqual([]);
  });
});

describe("session lifetime (PITFALLS A4)", () => {
  const now = new Date("2026-11-24T12:00:00Z");
  it("idle window is a day and the absolute cap is seven days", () => {
    expect(SESSION_IDLE_SECONDS).toBe(86_400);
    expect(SESSION_ABSOLUTE_LIFETIME_MS).toBe(7 * 86_400_000);
  });
  it("refuses a session created seven or more days ago, however active", () => {
    expect(sessionPastAbsoluteLifetime(new Date(now.getTime() - 6 * 86_400_000), now)).toBe(false);
    expect(sessionPastAbsoluteLifetime(new Date(now.getTime() - 7 * 86_400_000), now)).toBe(true);
    expect(sessionPastAbsoluteLifetime(new Date(now.getTime() - 30 * 86_400_000), now)).toBe(true);
    expect(sessionPastAbsoluteLifetime("not a date", now)).toBe(true);
  });
});
