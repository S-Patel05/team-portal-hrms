/**
 * FINX-01 (user decision 2026-11-25): finance is top management only. Every role except Super
 * Admin sees only "My salary" in Pay; payroll administration, Finance and Expenses (and every
 * financial record) are Super Admin only, on every surface: permission matrix, per-user grants,
 * nav, ⌘K palette, finance pages, server actions, API routes and the browser extension.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROLES, ROLE_PERMISSIONS, TOP_MANAGEMENT_PERMISSIONS, isSuperAdminOnlyGrant, roleMayHold, type Permission } from "@/platform/authz/permissions";
import { can, resolvePermissions } from "@/platform/authz/policy";
import { visibleNav, NAV_ITEMS, navAllows } from "@/config/nav";
import { paletteActions } from "@/modules/finance/palette";
import { NEVER_EXTENSION_PERMISSIONS } from "@/modules/devices/scopes";
import { fakeActor } from "../helpers/actor";

const BELOW = ROLES.filter((r) => r !== "super_admin");
const ROOT = path.resolve(__dirname, "../..");

function files(dir: string, match: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p, match));
    else if (match.test(name)) out.push(p);
  }
  return out;
}

describe("FINX-01: the permission matrix", () => {
  it("lists exactly finance, expenses, payroll administration and compensation as top-management permissions (not salary.self)", () => {
    expect([...TOP_MANAGEMENT_PERMISSIONS].sort()).toEqual(
      ["compensation.manage", "compensation.view", "expenses.approve", "expenses.manage", "finance.manage", "finance.view", "payroll.approve", "payroll.disburse", "payroll.prepare", "payroll.publish"].sort(),
    );
    expect(TOP_MANAGEMENT_PERMISSIONS).not.toContain("salary.self");
  });

  for (const role of ROLES) {
    it(`${role} ${role === "super_admin" ? "holds every" : "holds no"} finance/payroll permission by default and keeps salary.self`, () => {
      for (const p of TOP_MANAGEMENT_PERMISSIONS) {
        expect(ROLE_PERMISSIONS[role][p] !== undefined, `${role} ${p}`).toBe(role === "super_admin");
        expect(can(fakeActor(role), p), `${role} ${p}`).toBe(role === "super_admin");
      }
      expect(can(fakeActor(role), "salary.self")).toBe(true);
    });
  }

  it("a per-user grant below Super Admin never takes effect, even company-wide", () => {
    for (const role of BELOW) {
      const perms = resolvePermissions(role, TOP_MANAGEMENT_PERMISSIONS.map((permission) => ({ permission, effect: "grant" as const, scope: "org" as const })));
      for (const p of TOP_MANAGEMENT_PERMISSIONS) expect(perms.has(p), `${role} ${p}`).toBe(false);
      expect(roleMayHold(role, "finance.view")).toBe(false);
      // An actor assembled by hand still cannot use them (defense in depth in scopeOf).
      const forged = { ...fakeActor(role), permissions: new Map(TOP_MANAGEMENT_PERMISSIONS.map((p) => [p, "org" as const])) };
      for (const p of TOP_MANAGEMENT_PERMISSIONS) expect(can(forged, p), `${role} ${p}`).toBe(false);
    }
  });

  it("only a Super Admin may grant them", () => {
    for (const p of TOP_MANAGEMENT_PERMISSIONS) expect(isSuperAdminOnlyGrant(p)).toBe(true);
  });

  it("no browser-extension connection can ever hold them", () => {
    for (const p of TOP_MANAGEMENT_PERMISSIONS) expect(NEVER_EXTENSION_PERMISSIONS).toContain(p);
  });
});

describe("FINX-01: navigation and ⌘K", () => {
  const permsOf = (role: (typeof ROLES)[number]) => [...resolvePermissions(role).keys()];

  for (const role of ROLES) {
    it(`${role} sees ${role === "super_admin" ? "My salary, Payroll, Finance and Expenses" : "only My salary"} under Pay`, () => {
      const pay = visibleNav(permsOf(role)).find((s) => s.id === "pay");
      const titles = pay?.items.map((i) => i.title) ?? [];
      expect(titles).toEqual(role === "super_admin" ? ["My salary", "Payroll", "Finance", "Expenses"] : ["My salary"]);
    });
  }

  it("hidden finance pages (searchable in ⌘K) are Super Admin only", () => {
    const finance = NAV_ITEMS.filter((i) => i.href.startsWith("/finance") || i.href.startsWith("/payroll"));
    expect(finance.length).toBeGreaterThanOrEqual(8);
    for (const item of finance) {
      for (const role of BELOW) expect(navAllows(item, permsOf(role)), `${role} ${item.href}`).toBe(false);
      expect(navAllows(item, permsOf("super_admin")), item.href).toBe(true);
    }
  });

  it("every finance palette action needs a top-management permission", () => {
    for (const a of paletteActions) {
      expect(a.permission, a.id).toBeDefined();
      expect((TOP_MANAGEMENT_PERMISSIONS as readonly string[]).includes(a.permission as Permission), a.id).toBe(true);
      for (const role of BELOW) expect(can(fakeActor(role), a.permission!), `${role} ${a.id}`).toBe(false);
    }
  });
});

describe("FINX-01: routes, server actions and API enforce it", () => {
  it("every finance page refuses anyone without finance.view (or a finance permission)", () => {
    const pages = files(path.join(ROOT, "src/app/(app)/finance"), /^page\.tsx$/);
    expect(pages.length).toBeGreaterThanOrEqual(11);
    for (const p of pages) {
      const src = readFileSync(p, "utf8");
      const guarded = /if \(!can\(actor, "finance\.view"\)\)/.test(src) || /requirePagePermission\("finance\.manage"\)/.test(src) || /if \(!hasAny\(actor, \["finance\.view", "expenses\.manage", "expenses\.approve"\]\)\)/.test(src) || /requirePagePermission\("finance\.(view|manage)"\)/.test(src);
      expect(guarded, path.relative(ROOT, p)).toBe(true);
    }
  });

  it("every cash-book server action requires a finance permission", () => {
    const src = readFileSync(path.join(ROOT, "src/modules/finance/ledger-actions.ts"), "utf8");
    const actions = src.split("defineAction({").slice(1);
    expect(actions.length).toBeGreaterThanOrEqual(25);
    for (const a of actions) expect(a).toMatch(/permission: "finance\.(view|manage)"/);
    const older = readFileSync(path.join(ROOT, "src/modules/finance/actions.ts"), "utf8").split("defineAction({").slice(1);
    for (const a of older) expect(a).toMatch(/permission: (\[?"(finance|expenses)\.)/);
  });

  it("every finance API route requires finance.view", () => {
    const routes = files(path.join(ROOT, "src/app/api/finance"), /^route\.ts$/);
    expect(routes.length).toBeGreaterThanOrEqual(2);
    for (const r of routes) expect(readFileSync(r, "utf8"), path.relative(ROOT, r)).toMatch(/permission: "finance\.view"/);
  });
});
