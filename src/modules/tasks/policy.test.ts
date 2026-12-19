import { describe, expect, it } from "vitest";
import { fakeActor } from "../../../tests/helpers/actor";
import {
  canClaimItem,
  canManageItem,
  canViewItem,
  canWorkOnItem,
  daysOverdue,
  isOverdue,
  linkHref,
  normaliseRequirementKey,
  parseLinkTarget,
  type ItemFacts,
} from "./policy";

const lead = { ...fakeActor("team_lead", { id: "lead", team: ["emp-a", "emp-b"] }), teamIds: ["team-1"], ledTeamIds: ["team-1"] };
const empA = { ...fakeActor("employee", { id: "emp-a" }), teamIds: ["team-1"] };
const outsider = { ...fakeActor("employee", { id: "emp-x" }), teamIds: ["team-9"] };
const manager = fakeActor("manager", { id: "mgr" });

const personal: ItemFacts = { creatorId: "emp-a", assigneeEmployeeId: "emp-a", assigneeTeamId: null, isPersonal: true };
const assignedToA: ItemFacts = { creatorId: "lead", assigneeEmployeeId: "emp-a", assigneeTeamId: null, isPersonal: false };
const teamItem: ItemFacts = { creatorId: "lead", assigneeEmployeeId: null, assigneeTeamId: "team-1", isPersonal: false };
const otherTeamItem: ItemFacts = { creatorId: "mgr", assigneeEmployeeId: "emp-z", assigneeTeamId: null, isPersonal: false };

describe("action item visibility (TASK-01/02/04)", () => {
  it("keeps personal items private to their owner, even from leads and managers", () => {
    expect(canViewItem(empA, personal)).toBe(true);
    expect(canViewItem(lead, personal)).toBe(false);
    expect(canViewItem(manager, personal)).toBe(false);
    expect(canManageItem(manager, personal)).toBe(false);
  });

  it("lets the assignee, the creator and assigners in scope see assigned items", () => {
    expect(canViewItem(empA, assignedToA)).toBe(true);
    expect(canViewItem(lead, assignedToA)).toBe(true);
    expect(canViewItem(manager, assignedToA)).toBe(true);
    expect(canViewItem(outsider, assignedToA)).toBe(false);
  });

  it("shows team items to team members and leads only", () => {
    expect(canViewItem(empA, teamItem)).toBe(true);
    expect(canViewItem(outsider, teamItem)).toBe(false);
    expect(canViewItem(lead, otherTeamItem)).toBe(false);
    expect(canViewItem(manager, otherTeamItem)).toBe(true);
  });
});

describe("action item rights", () => {
  it("assignees work on but do not manage items assigned to them", () => {
    expect(canWorkOnItem(empA, assignedToA)).toBe(true);
    expect(canManageItem(empA, assignedToA)).toBe(false);
    expect(canManageItem(lead, assignedToA)).toBe(true);
  });

  it("team members work on and can claim unclaimed team items", () => {
    expect(canWorkOnItem(empA, teamItem)).toBe(true);
    expect(canClaimItem(empA, { ...teamItem, status: "todo" })).toBe(true);
    expect(canClaimItem(empA, { ...teamItem, status: "done" })).toBe(false);
    expect(canClaimItem(outsider, { ...teamItem, status: "todo" })).toBe(false);
    expect(canClaimItem(empA, { ...teamItem, assigneeEmployeeId: "emp-a", status: "todo" })).toBe(false);
  });

  it("outsiders can neither work on nor manage", () => {
    expect(canWorkOnItem(outsider, assignedToA)).toBe(false);
    expect(canManageItem(outsider, teamItem)).toBe(false);
  });
});

describe("overdue math", () => {
  it("is overdue only before today and only while open", () => {
    expect(isOverdue({ dueDate: "2026-11-23", status: "todo" }, "2026-11-24")).toBe(true);
    expect(isOverdue({ dueDate: "2026-11-24", status: "todo" }, "2026-11-24")).toBe(false);
    expect(isOverdue({ dueDate: "2026-11-01", status: "done" }, "2026-11-24")).toBe(false);
    expect(isOverdue({ dueDate: null, status: "todo" }, "2026-11-24")).toBe(false);
    expect(daysOverdue("2026-11-20", "2026-11-24")).toBe(4);
    expect(daysOverdue("2026-11-30", "2026-11-24")).toBe(0);
  });
});

describe("typed links (TASK-03)", () => {
  it("parses project, spec and requirement portal links", () => {
    expect(parseLinkTarget("/projects/atlas-logistics")).toEqual({ entityType: "project", entityId: "atlas-logistics", projectId: "atlas-logistics", refKey: null });
    expect(parseLinkTarget("https://portal.example.com/projects/p123/specs/s456/edit")).toEqual({
      entityType: "spec",
      entityId: "s456",
      projectId: "p123",
      refKey: null,
    });
    expect(parseLinkTarget("/projects/p123/specs/s456?req=req-ord-014")).toEqual({ entityType: "requirement", entityId: "s456", projectId: "p123", refKey: "REQ-ORD-014" });
    expect(parseLinkTarget("/projects/p123/specs/s456#REQ-AUTH-2")?.refKey).toBe("REQ-AUTH-2");
  });

  it("rejects anything that is not a portal project or spec", () => {
    expect(parseLinkTarget("")).toBeNull();
    expect(parseLinkTarget("https://evil.example.com/phish")).toBeNull();
    expect(parseLinkTarget("/tasks/123")).toBeNull();
    expect(parseLinkTarget("javascript:alert(1)")).toBeNull();
  });

  it("normalises requirement keys and builds hrefs", () => {
    expect(normaliseRequirementKey(" req-ord-014 ")).toBe("REQ-ORD-014");
    expect(normaliseRequirementKey("not a key")).toBeNull();
    expect(linkHref({ entityType: "requirement", entityId: "s1", projectId: "p1", refKey: "REQ-A-1" })).toBe("/projects/p1/specs/s1?req=REQ-A-1");
    expect(linkHref({ entityType: "project", entityId: "p1", projectId: "p1", refKey: null })).toBe("/projects/p1");
  });
});
