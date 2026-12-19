import { describe, expect, it } from "vitest";
import { type Permission, type Role } from "@/platform/authz/permissions";
import { resolvePermissions } from "@/platform/authz/policy";
import { matchNav } from "@/config/nav";
import { availableViews, composeView, fallbackPlacement, resolveView, type PlaceableWidget } from "./views";

function actorFor(role: Role, extra: Permission[] = [], minus: Permission[] = []) {
  // Resolved exactly as the actor loader does, so a grant below Super Admin of a top-management permission is dropped (FINX-01).
  const perms = new Set<Permission>(resolvePermissions(role, extra.map((permission) => ({ permission, effect: "grant" as const, scope: "org" as const }))).keys());
  for (const p of minus) perms.delete(p);
  return { role, permissions: perms };
}

const w = (id: string, size: PlaceableWidget["size"] = "md", permission?: Permission, order = 100): PlaceableWidget => ({ id, size, permission, order });

describe("role dashboards: views", () => {
  it("lands each role on its own view (PLAT-08)", () => {
    expect(resolveView(actorFor("employee"))).toBe("day");
    expect(resolveView(actorFor("team_lead"))).toBe("team");
    expect(resolveView(actorFor("manager"))).toBe("team");
    expect(resolveView(actorFor("admin"))).toBe("team");
    expect(resolveView(actorFor("super_admin"))).toBe("finance");
  });

  it("offers only the views the permissions allow", () => {
    expect(availableViews(actorFor("employee")).map((v) => v.id)).toEqual(["day"]);
    expect(availableViews(actorFor("team_lead")).map((v) => v.id)).toEqual(["day", "team"]);
    expect(availableViews(actorFor("manager")).map((v) => v.id)).toEqual(["day", "team", "pipeline"]);
    expect(availableViews(actorFor("super_admin")).map((v) => v.id)).toEqual(["day", "team", "finance", "pipeline", "company"]);
  });

  it("finance view needs finance.view, which only Super Admins hold (FINX-01); a revoke removes it", () => {
    expect(availableViews(actorFor("super_admin", [], ["finance.view"])).map((v) => v.id)).not.toContain("finance");
    expect(availableViews(actorFor("manager")).map((v) => v.id)).not.toContain("finance");
    expect(availableViews(actorFor("team_lead", ["finance.view"])).map((v) => v.id)).not.toContain("finance");
  });

  it("ignores a requested view the actor may not open and falls back to home", () => {
    expect(resolveView(actorFor("employee"), "finance")).toBe("day");
    expect(resolveView(actorFor("employee"), "company")).toBe("day");
    expect(resolveView(actorFor("manager"), "pipeline")).toBe("pipeline");
    expect(resolveView(actorFor("manager"), "nonsense")).toBe("team");
  });

  it("falls back to the first available view when the role's home is revoked", () => {
    expect(resolveView(actorFor("admin", [], ["attendance.team.read", "eod.team.read", "leave.approve"]))).toBe("day");
  });
});

describe("role dashboards: composition", () => {
  const widgets = [
    w("tasks.mine", "lg"),
    w("attendance.today"),
    w("eod.today", "sm"),
    w("leave.balance", "sm"),
    w("foundation.attention", "full"),
    w("attendance.working-now"),
    w("dashboards.approvals", "sm"),
    w("specs.reviews", "sm", "specs.review"),
  ];

  it("orders the day view's columns by rank, not registry order", () => {
    const v = composeView("day", widgets);
    expect(v.main.map((x) => x.id)).toEqual(["attendance.today", "tasks.mine"]);
    expect(v.side.map((x) => x.id)).toEqual(["eod.today", "leave.balance", "specs.reviews"]);
  });

  it("never shows the old attention tiles (replaced by the strip)", () => {
    for (const view of ["day", "team", "finance", "pipeline", "company"] as const) {
      const v = composeView(view, widgets);
      expect([...v.main, ...v.side].some((x) => x.id === "foundation.attention")).toBe(false);
    }
  });

  it("can place one widget in two views", () => {
    expect(composeView("pipeline", widgets).side.map((x) => x.id)).toEqual(["specs.reviews"]);
  });

  it("places unknown (future) widgets by permission and size", () => {
    expect(fallbackPlacement(w("proposals.open", "lg", "proposals.read"))).toMatchObject({ view: "pipeline", column: "main" });
    expect(fallbackPlacement(w("x.y", "sm", "expenses.approve"))).toMatchObject({ view: "finance", column: "side" });
    expect(fallbackPlacement(w("x.z", "md", "leave.approve"))).toMatchObject({ view: "team", column: "side" });
    expect(fallbackPlacement(w("x.w", "md"))).toMatchObject({ view: "day", column: "side" });
    const v = composeView("pipeline", [...widgets, w("generation.queue", "lg", "engine.run", 500)]);
    expect(v.main.map((x) => x.id)).toEqual(["generation.queue"]);
  });

  it("only includes widgets passed in (visibility is decided before composing)", () => {
    expect(composeView("finance", widgets)).toEqual({ main: [], side: [] });
  });
});

describe("shell navigation active state", () => {
  it("highlights Clients & projects on project pages and keeps longest-prefix matches", () => {
    expect(matchNav("/projects/abc/specs/def")?.href).toBe("/clients");
    expect(matchNav("/leave/calendar")?.href).toBe("/leave/calendar");
    expect(matchNav("/leave/team")?.href).toBe("/leave");
    expect(matchNav("/settings/leave/holidays")?.href).toBe("/settings/leave");
    expect(matchNav("/projectsx")).toBeUndefined();
  });
});
