import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { employees } from "@/modules/org/schema";
import { assertWritable, authorize, can, hasAny, resolvePermissions, scopeOf, scopedEmployeeIds, whereScoped } from "@/platform/authz/policy";
import { ORG_ONLY_PERMISSIONS, PERMISSIONS, ROLES, ROLE_PERMISSIONS, isOrgOnlyPermission, type Permission, type Role } from "@/platform/authz/permissions";
import { ForbiddenError, ReadOnlyError } from "@/platform/errors";
import { NAV_ITEMS, navAllows } from "@/config/nav";
import { fakeActor } from "../helpers/actor";

/**
 * Role-by-permission matrix (RBAC-01/03/04). Each row lists the roles that hold the
 * permission BY DEFAULT. Changing the matrix must change this table (reviewed in PRs).
 */
const S = "super_admin",
  A = "admin",
  M = "manager",
  T = "team_lead",
  E = "employee";
const MATRIX: Record<Permission, Role[]> = {
  "people.read": [S, A, M, T, E],
  "people.manage": [S, A],
  "teams.manage": [S, A, M],
  "roles.manage": [S, A],
  "audit.read": [S, A],
  impersonate: [S],
  "settings.manage": [S, A],
  "attendance.self": [S, A, M, T, E],
  "attendance.team.read": [S, A, M, T],
  "attendance.team.approve": [S, A, M, T],
  "presence.self": [S, A, M, T, E],
  "tasks.self": [S, A, M, T, E],
  "tasks.assign": [S, A, M, T],
  "eod.self": [S, A, M, T, E],
  "eod.team.read": [S, A, M, T],
  "leave.self": [S, A, M, T, E],
  "leave.approve": [S, A, M, T],
  "leave.manage": [S, A],
  "holidays.manage": [S, A],
  // FINX-01 (user decision 2026-11-25): finance, expenses, payroll administration and compensation are Super Admin only.
  "compensation.view": [S],
  "compensation.manage": [S],
  "payroll.prepare": [S],
  "payroll.approve": [S],
  "payroll.disburse": [S],
  "payroll.publish": [S],
  "finance.view": [S],
  "finance.manage": [S],
  "expenses.manage": [S],
  "expenses.approve": [S],
  "salary.self": [S, A, M, T, E],
  "ai.manage": [S],
  "vault.manage": [S],
  "clients.manage": [S, A, M],
  "projects.read": [S, A, M, T, E],
  "projects.manage": [S, A, M],
  "engine.run": [S, A, M, T, E],
  "specs.read": [S, A, M, T, E],
  "specs.edit": [S, A, M, T, E],
  "specs.baseline": [S, M],
  "specs.review": [S, A, M, T, E],
  "changes.request": [S, A, M, T, E],
  "changes.approve": [S, M],
  "proposals.read": [S, A, M, T, E],
  "proposals.manage": [S, A, M],
  "pricing.view": [S, M],
  "pricing.share_external": [],
  "exports.create": [S, A, M],
  "share.manage": [S, A, M],
  "brandkit.manage": [S, A],
};

describe("role → permission matrix", () => {
  it("covers every declared permission", () => {
    expect(Object.keys(MATRIX).sort()).toEqual([...PERMISSIONS].sort());
  });

  for (const permission of PERMISSIONS) {
    for (const role of ROLES) {
      const expected = MATRIX[permission].includes(role);
      it(`${role} ${expected ? "has" : "lacks"} ${permission}`, () => {
        expect(ROLE_PERMISSIONS[role][permission] !== undefined).toBe(expected);
        expect(can(fakeActor(role), permission)).toBe(expected);
      });
    }
  }

  it("keeps pricing.view to Manager + Super Admin; Admin only via explicit grant (RBAC-03)", () => {
    expect(can(fakeActor("admin"), "pricing.view")).toBe(false);
    const granted = fakeActor("admin", { overrides: [{ permission: "pricing.view", effect: "grant", scope: "org" }] });
    expect(can(granted, "pricing.view")).toBe(true);
  });

  it("nobody can share priced documents externally by default", () => {
    for (const role of ROLES) expect(can(fakeActor(role), "pricing.share_external")).toBe(false);
  });
});

describe("per-user overrides (RBAC-02)", () => {
  it("revoke removes a role default; grant adds; expired overrides are ignored", () => {
    const now = new Date("2026-11-24T00:00:00Z");
    const perms = resolvePermissions(
      "manager",
      [
        { permission: "pricing.view", effect: "revoke", scope: "org" },
        { permission: "audit.read", effect: "grant", scope: "org" },
        { permission: "roles.manage", effect: "grant", scope: "org", expiresAt: new Date("2026-01-01") },
      ],
      now,
    );
    expect(perms.has("pricing.view")).toBe(false);
    expect(perms.get("audit.read")).toBe("org");
    expect(perms.has("roles.manage")).toBe(false);
  });

  it("a grant widens scope but never narrows it", () => {
    const perms = resolvePermissions("team_lead", [{ permission: "leave.approve", effect: "grant", scope: "self" }]);
    expect(perms.get("leave.approve")).toBe("team");
    const wider = resolvePermissions("team_lead", [{ permission: "leave.approve", effect: "grant", scope: "org" }]);
    expect(wider.get("leave.approve")).toBe("org");
  });
});

describe("company-wide finance permissions count only at org scope", () => {
  // people.manage joined the list (re-review): People services authorize it company-wide.
  const FINANCE: Permission[] = ["finance.view", "finance.manage", "expenses.manage", "expenses.approve", "people.manage"];

  it("declares exactly the finance, expense and people-management permissions as org-only", () => {
    expect([...ORG_ONLY_PERMISSIONS].sort()).toEqual([...FINANCE].sort());
    for (const p of PERMISSIONS) expect(isOrgOnlyPermission(p)).toBe(FINANCE.includes(p));
    // Every role default for them is already company-wide.
    for (const role of ROLES) for (const p of FINANCE) expect([undefined, "org"]).toContain(ROLE_PERMISSIONS[role][p]);
  });

  it("a team- or self-scoped grant is ignored when resolving permissions", () => {
    for (const scope of ["team", "self"] as const) {
      const perms = resolvePermissions("team_lead", FINANCE.map((permission) => ({ permission, effect: "grant" as const, scope })));
      for (const p of FINANCE) expect(perms.has(p)).toBe(false);
    }
    // people.manage is org-only but not top-management: an org grant still counts below Super Admin.
    const org = resolvePermissions("team_lead", [{ permission: "people.manage", effect: "grant", scope: "org" }]);
    expect(org.get("people.manage")).toBe("org");
    // Other permissions keep their narrow grants.
    expect(resolvePermissions("employee", [{ permission: "leave.approve", effect: "grant", scope: "team" }]).get("leave.approve")).toBe("team");
  });

  it("an actor holding them below org scope is treated as not holding them (defense in depth)", () => {
    // An actor assembled without resolvePermissions (e.g. a future loader) carrying narrow finance scopes.
    const base = fakeActor("team_lead", { id: "lead", team: ["member-1"] });
    const lead = { ...base, permissions: new Map([...base.permissions, ...FINANCE.map((p) => [p, "team"] as const)]) };
    for (const p of FINANCE) {
      expect(scopeOf(lead, p)).toBeNull();
      expect(can(lead, p)).toBe(false);
      expect(can(lead, p, { employeeId: "member-1" })).toBe(false);
      expect(() => authorize(lead, p)).toThrow(ForbiddenError);
      expect(scopedEmployeeIds(lead, p)).toEqual([]);
      expect(new PgDialect().sqlToQuery(whereScoped(lead, p, employees.id)).sql).toBe("false");
    }
    expect(hasAny(lead, FINANCE)).toBe(false);
    expect(hasAny(fakeActor("admin"), FINANCE)).toBe(true);
    expect(can(fakeActor("super_admin"), "finance.manage")).toBe(true);
  });
});

describe("resource scoping", () => {
  const lead = fakeActor("team_lead", { id: "lead", team: ["member-1", "member-2"] });

  it("team scope covers led-team members and self only", () => {
    expect(can(lead, "leave.approve", { employeeId: "member-1" })).toBe(true);
    expect(can(lead, "leave.approve", { employeeId: "lead" })).toBe(true);
    expect(can(lead, "leave.approve", { employeeId: "stranger" })).toBe(false);
  });

  it("self scope covers only own records", () => {
    const emp = fakeActor("employee", { id: "e1" });
    expect(can(emp, "attendance.self", { employeeId: "e1" })).toBe(true);
    expect(can(emp, "attendance.self", { employeeId: "e2" })).toBe(false);
    expect(can(emp, "leave.approve", { employeeId: "e1" })).toBe(false);
  });

  it("org scope covers everyone", () => {
    expect(can(fakeActor("manager"), "leave.approve", { employeeId: "anyone" })).toBe(true);
  });

  it("authorize() throws ForbiddenError", () => {
    expect(() => authorize(fakeActor("employee"), "payroll.approve")).toThrow(ForbiddenError);
  });

  it("whereScoped mirrors can() as SQL", () => {
    const dialect = new PgDialect();
    const render = (a: ReturnType<typeof fakeActor>, p: Permission) => dialect.sqlToQuery(whereScoped(a, p, employees.id));
    expect(render(fakeActor("employee"), "payroll.approve").sql).toBe("false");
    expect(render(fakeActor("manager"), "leave.approve").sql).toBe("true");
    const self = render(fakeActor("employee", { id: "e1" }), "attendance.self");
    expect(self.sql).toContain("=");
    expect(self.params).toEqual(["e1"]);
    const team = render(lead, "leave.approve");
    expect(team.sql.toLowerCase()).toContain(" in ");
    expect(new Set(team.params)).toEqual(new Set(["lead", "member-1", "member-2"]));
  });

  it("read-only (view as) actors cannot write", () => {
    expect(() => assertWritable(fakeActor("super_admin", { readOnly: true }))).toThrow(ReadOnlyError);
    expect(() => assertWritable(fakeActor("super_admin"))).not.toThrow();
  });
});

describe("navigation follows permissions", () => {
  it("every nav item is reachable by at least one role", () => {
    for (const item of NAV_ITEMS) {
      const ok = ROLES.some((r) => navAllows(item, Object.keys(ROLE_PERMISSIONS[r])));
      expect(ok, item.href).toBe(true);
    }
  });

  it("employees do not see admin, finance or people management", () => {
    const perms = Object.keys(ROLE_PERMISSIONS.employee);
    const hrefs = NAV_ITEMS.filter((i) => navAllows(i, perms)).map((i) => i.href);
    for (const forbidden of ["/people", "/payroll", "/finance", "/admin/audit", "/admin/access", "/admin/ai", "/settings"]) {
      expect(hrefs).not.toContain(forbidden);
    }
    expect(hrefs).toContain("/my/salary");
  });
});
