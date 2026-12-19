import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLES, roleHasPermission, type Role } from "@/platform/authz/permissions";
import { placeCard } from "./placement";
import {
  applyPersist,
  clampStep,
  matchPage,
  nextTourAfter,
  normaliseProgress,
  pageTourFor,
  reduceTour,
  resumeIndex,
  shouldOfferWelcome,
  stepsFor,
  suggestedTour,
  tourVisibleForPermissions,
  tourStatusLabel,
  visibleTours,
} from "./state";
import { tourById, TOURS } from "./tours";
import { paletteActions } from "./palette";
import type { TourAudience, TourProgressMap } from "./types";

const as = (role: Role): TourAudience => ({ role, permissions: PERMISSIONS.filter((p) => roleHasPermission(role, p)) });
const titles = (role: Role) => visibleTours(TOURS, as(role), "app").map((t) => t.id);

describe("tours per role", () => {
  it("everyone gets the basics and the workday; only Super Admins get money", () => {
    for (const r of ROLES) {
      expect(titles(r)).toContain("basics");
      expect(titles(r)).toContain("workday");
    }
    // Employees see client work only for the projects they are on (projects.read, own scope).
    expect(titles("employee")).toEqual(["basics", "workday", "client-work"]);
    expect(titles("team_lead")).toContain("team");
    expect(titles("super_admin")).toEqual(["basics", "workday", "team", "money", "client-work", "admin"]);
    expect(titles("manager")).not.toContain("money");
  });

  it("an employee never sees a step for a permission they lack", () => {
    const employee = as("employee");
    for (const t of visibleTours(TOURS, employee)) {
      for (const s of stepsFor(t, employee)) {
        if (s.needs) expect(s.needs.some((p) => employee.permissions.includes(p))).toBe(true);
        expect(s.path ?? "").not.toMatch(/^\/(payroll|finance|admin|people|settings)/);
      }
    }
  });

  it("the Super Admin tour covers payroll, finance, clients and admin pages", () => {
    const sa = as("super_admin");
    const paths = new Set(visibleTours(TOURS, sa, "app").flatMap((t) => stepsFor(t, sa).map((s) => s.path).filter(Boolean)));
    for (const p of ["/payroll", "/finance", "/finance/reports", "/finance/retainers", "/clients", "/specs", "/admin/access", "/admin/ai", "/admin/brand-kit", "/admin/audit", "/settings"]) {
      expect(paths, p).toContain(p);
    }
  });

  it("people who clock in find their status on the clock button, never on an empty status slot", () => {
    for (const r of ROLES) {
      const a = as(r);
      if (!a.permissions.includes("attendance.self")) continue;
      for (const t of visibleTours(TOURS, a, "app")) for (const s of stepsFor(t, a)) expect(s.anchor, `${r} ${t.id}/${s.id}`).not.toBe("shell.status");
    }
    const employee = as("employee");
    expect(stepsFor(tourById("workday")!, employee).map((s) => s.id)).toContain("status-clock");
    // Presence only (no clock): the status chip is the anchor.
    const presenceOnly: TourAudience = { role: "employee", permissions: ["presence.self"] };
    expect(stepsFor(tourById("basics")!, presenceOnly).map((s) => s.anchor)).toContain("shell.status");
  });

  it("'More than one Home' is only for people with more than one Home view", () => {
    const ids = (r: Role) => stepsFor(tourById("basics")!, as(r)).map((s) => s.id);
    expect(ids("employee")).not.toContain("home-views");
    expect(ids("team_lead")).toContain("home-views");
    expect(ids("super_admin")).toContain("home-views");
  });

  it("the command bar lists only the tours a person can take, and 'Take the tour' ranks first", () => {
    for (const r of ROLES) {
      const a = as(r);
      const perms = new Set(a.permissions);
      const listed = paletteActions.filter((x) => x.id !== "tour.start" && (!x.visible || x.visible(perms))).map((x) => x.id.replace(/^tour\./, ""));
      expect(listed, r).toEqual(visibleTours(TOURS, a, "app").map((t) => t.id));
    }
    expect(paletteActions.find((x) => x.id === "tour.start")!.lead).toBe(true);
    expect(tourVisibleForPermissions(tourById("money")!, new Set(as("employee").permissions))).toBe(false);
  });
});

describe("running a tour", () => {
  it("next, back, the last step and Esc", () => {
    let r = reduceTour(null, { type: "start", tourId: "basics", total: 3 });
    expect(r.run).toEqual({ tourId: "basics", index: 0, total: 3 });
    expect(r.persist).toEqual({ tourId: "basics", status: "active", step: 0 });
    r = reduceTour(r.run, { type: "back" });
    expect(r.run?.index).toBe(0);
    expect(r.persist).toBeNull();
    r = reduceTour(r.run, { type: "next" });
    r = reduceTour(r.run, { type: "next" });
    expect(r.run?.index).toBe(2);
    const paused = reduceTour({ tourId: "basics", index: 1, total: 3 }, { type: "exit" });
    expect(paused.run).toBeNull();
    expect(paused.persist).toEqual({ tourId: "basics", status: "paused", step: 1 });
    // Esc on the last card counts as finished.
    expect(reduceTour(r.run, { type: "exit" }).persist).toEqual({ tourId: "basics", status: "done", step: 2 });
    const done = reduceTour(r.run, { type: "next" });
    expect(done.run).toBeNull();
    expect(done.persist).toEqual({ tourId: "basics", status: "done", step: 2 });
  });

  it("resumes where it was left, and restarts a finished one", () => {
    expect(resumeIndex({ status: "paused", step: 4, updatedAt: "" }, 9)).toBe(4);
    expect(resumeIndex({ status: "paused", step: 40, updatedAt: "" }, 9)).toBe(0);
    expect(resumeIndex({ status: "paused", step: 7, updatedAt: "" }, 9)).toBe(7);
    expect(resumeIndex({ status: "done", step: 8, updatedAt: "" }, 9)).toBe(0);
    expect(resumeIndex(undefined, 9)).toBe(0);
    expect(clampStep(-3, 5)).toBe(0);
    expect(tourStatusLabel({ status: "paused", step: 3, updatedAt: "" }, 9)).toMatchObject({ inProgress: true, label: "Stopped at step 4 of 9" });
    expect(tourStatusLabel({ status: "done", step: 8, updatedAt: "" }, 9).done).toBe(true);
  });

  it("peeking at a finished tour and leaving keeps it finished", () => {
    let p: TourProgressMap = applyPersist({}, { tourId: "basics", status: "done", step: 10 });
    p = applyPersist(p, { tourId: "basics", status: "paused", step: 2 });
    expect(p.basics.status).toBe("done");
    p = applyPersist(p, { tourId: "basics", status: "active", step: 0 });
    expect(p.basics.status).toBe("active");
  });

  it("starting a tour with no steps does nothing", () => {
    expect(reduceTour(null, { type: "start", tourId: "x", total: 0 }).run).toBeNull();
  });
});

describe("suggestions and offers", () => {
  const sa = as("super_admin");
  it("suggests the first unfinished tour and chains to the next", () => {
    expect(suggestedTour(TOURS, sa, {})?.id).toBe("basics");
    const p: TourProgressMap = { basics: { status: "done", step: 10, updatedAt: "" } };
    expect(suggestedTour(TOURS, sa, p)?.id).toBe("workday");
    expect(nextTourAfter(TOURS, "basics", sa, p)?.id).toBe("workday");
    expect(nextTourAfter(TOURS, "admin", sa, p)).toBeNull();
    expect(nextTourAfter(TOURS, "client-work", as("employee"), p)).toBeNull();
  });

  it("offers the welcome tour once, never after an answer", () => {
    expect(shouldOfferWelcome(TOURS, sa, {})?.id).toBe("basics");
    expect(shouldOfferWelcome(TOURS, sa, { basics: { status: "dismissed", step: 0, updatedAt: "" } })).toBeNull();
    expect(shouldOfferWelcome(TOURS, sa, { basics: { status: "paused", step: 3, updatedAt: "" } })).toBeNull();
  });

  it("page tours match their page only and are offered once", () => {
    expect(matchPage("/payroll/runs/*", "/payroll/runs/0199")).toBe(true);
    expect(matchPage("/payroll/runs/*", "/payroll/runs")).toBe(false);
    expect(matchPage("/projects/*", "/projects/abc/specs")).toBe(false);
    expect(matchPage("/projects/*/specs/*/edit", "/projects/a/specs/b/edit")).toBe(true);
    expect(pageTourFor(TOURS, "/payroll/runs/r1", sa, {})?.id).toBe("page-payroll-run");
    expect(pageTourFor(TOURS, "/payroll/runs/r1", sa, { "page-payroll-run": { status: "dismissed", step: 0, updatedAt: "" } })).toBeNull();
    expect(pageTourFor(TOURS, "/payroll/runs/r1", as("employee"), {})).toBeNull();
    expect(pageTourFor(TOURS, "/finance", sa, {})?.id).toBe("page-finance");
  });

  it("cleans whatever the server or a stale browser sends", () => {
    expect(normaliseProgress({ a: { status: "done", step: 2.7, updatedAt: "x" }, b: { status: "weird" }, c: null })).toEqual({ a: { status: "done", step: 2, updatedAt: "x" } });
    expect(normaliseProgress("nope")).toEqual({});
  });
});

describe("coach mark placement", () => {
  const view = { width: 1440, height: 900 };
  const card = { width: 360, height: 200 };
  it("goes under the element when it fits", () => {
    const p = placeCard({ top: 10, left: 300, width: 400, height: 40 }, card, view);
    expect(p.side).toBe("bottom");
    expect(p.top).toBeGreaterThan(50);
  });
  it("goes to the right of a tall sidebar", () => {
    const p = placeCard({ top: 0, left: 0, width: 256, height: 900 }, card, view, "right");
    expect(p.side).toBe("right");
    expect(p.left).toBeGreaterThan(256);
  });
  it("is centred with no element and stays on screen", () => {
    const p = placeCard(null, card, view);
    expect(p.side).toBe("center");
    const q = placeCard({ top: 0, left: 1400, width: 40, height: 880 }, card, { width: 390, height: 844, bottomInset: 72 });
    expect(q.left).toBeGreaterThanOrEqual(12);
    expect(q.top + card.height).toBeLessThanOrEqual(844 - 72);
  });
});

describe("tour definitions", () => {
  it("ids are unique and every tour has steps", () => {
    const ids = TOURS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of TOURS) {
      expect(t.steps.length, t.id).toBeGreaterThan(0);
      const stepIds = t.steps.map((s) => s.id);
      expect(new Set(stepIds).size, t.id).toBe(stepIds.length);
      if (t.kind === "page") {
        expect(t.page, t.id).toBeTruthy();
        // Page tours never navigate away from their page.
        expect(t.steps.every((s) => !s.path), t.id).toBe(true);
      }
    }
    expect(tourById("basics")?.kind).toBe("app");
  });

  it("words stay short and plain (DIRECTION-V3 §10)", () => {
    for (const t of TOURS) {
      for (const s of t.steps) {
        expect(s.title.length, `${t.id}/${s.id}`).toBeLessThanOrEqual(48);
        expect(s.body.length, `${t.id}/${s.id}`).toBeLessThanOrEqual(170);
        for (const sentence of [s.body, s.phoneBody ?? ""].join(" ").split(/(?<=[.?])\s+/)) expect(sentence.split(/\s+/).length, `${t.id}/${s.id}: ${sentence}`).toBeLessThanOrEqual(24);
        expect(`${s.title} ${s.body}`).not.toMatch(/\b(EOD|PTO|dashboard|baselined|provenance|drift|elicitation)\b/i);
        // No legal names in tour copy (BUILD-CONTRACT §9).
        expect(`${s.title} ${s.body}`).not.toMatch(/Rohan Mehta/);
      }
    }
  });
});
