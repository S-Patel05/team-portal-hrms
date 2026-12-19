/**
 * Extension API, pure parts: the route table and its contract, the audit mirror for every write
 * (EXT-10), plain-English formatting, and the legal-name redaction used on every response.
 */
import { describe, expect, it } from "vitest";
import { EXT_ROUTES, EXT_SCOPES, type ExtRouteName, captureTaskRequest, decideApprovalRequest, saveEodRequest, tokenRequest } from "@/contracts/ext";
import { auditMirrors } from "./audit-mirrors";
import { REDACTED_NAME, needlePattern, redactWith } from "./egress";
import { badgeText, captureDescription, captureTitle, dueText, firstWord, hm, initialsOf, portalPathOrNull } from "./format";

const routes = Object.entries(EXT_ROUTES) as [ExtRouteName, (typeof EXT_ROUTES)[ExtRouteName]][];

describe("route table (contract v1)", () => {
  it("has one route per method and path, all under the versioned base", () => {
    const keys = routes.map(([, r]) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const [, r] of routes) expect(r.path).toMatch(/^\/[a-z0-9/:-]+$/);
  });

  it("every data route needs a bearer token and a scope, except who-am-I and the badge summary", () => {
    for (const [name, r] of routes) {
      if (name === "token" || name === "revoke") {
        expect(r.auth).toBe("none");
        continue;
      }
      expect(r.auth, name).toBe("bearer");
      if (name === "me" || name === "summary") expect(r.scope).toBeNull();
      else expect(EXT_SCOPES, name).toContain(r.scope);
    }
  });

  it("every bearer write mirrors a portal action in the audit log", () => {
    const writes = routes.filter(([, r]) => r.write && r.auth === "bearer").map(([n]) => n);
    expect(writes.length).toBeGreaterThan(10);
    for (const name of writes) {
      const m = (auditMirrors as Record<string, { action: string } | undefined>)[name];
      expect(m, `${name} has no audit mirror`).toBeDefined();
      expect(m!.action).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
    }
    // No mirror for a read or for a route that does not exist.
    for (const name of Object.keys(auditMirrors)) expect(EXT_ROUTES[name as ExtRouteName]?.write, name).toBe(true);
  });

  it("validates requests the way the portal does", () => {
    expect(tokenRequest.safeParse({ grant_type: "authorization_code", code: "kwx_ac_x", code_verifier: "short" }).success).toBe(false);
    expect(tokenRequest.safeParse({ grant_type: "password", username: "a", password: "b" }).success).toBe(false);
    expect(decideApprovalRequest.safeParse({ decision: "rejected" }).success).toBe(false);
    expect(decideApprovalRequest.safeParse({ decision: "rejected", comment: "Clashes with the release" }).success).toBe(true);
    expect(captureTaskRequest.safeParse({ url: "javascript:alert(1)", title: "x" }).success).toBe(false);
    expect(captureTaskRequest.safeParse({ url: "chrome://settings", title: "x" }).success).toBe(false);
    expect(captureTaskRequest.safeParse({ url: "https://example.com/a", title: "Spec" }).success).toBe(true);
    expect(saveEodRequest.safeParse({ workDate: "2026-11-25", lines: [], minutesWorked: null }).success).toBe(false);
    expect(saveEodRequest.safeParse({ workDate: "2026-11-25", lines: [], minutesWorked: null, submit: false }).success).toBe(true);
  });

  it("response schemas are allowlists: unknown fields are stripped", () => {
    const parsed = EXT_ROUTES.notificationsUnread.response.parse({ unread: 3, legalFirstName: "X", salary: 1 });
    expect(parsed).toEqual({ unread: 3 });
  });
});

describe("plain-English formatting", () => {
  it("durations, due dates and badge text", () => {
    expect(hm(0)).toBe("0 m");
    expect(hm(45)).toBe("45 m");
    expect(hm(120)).toBe("2 h");
    expect(hm(192)).toBe("3 h 12 m");
    expect(dueText(null, "2026-11-25", false)).toBeNull();
    expect(dueText("2026-11-25", "2026-11-25", false)).toBe("Due today");
    expect(dueText("2026-11-26", "2026-11-25", false)).toBe("Due tomorrow");
    expect(dueText("2026-12-04", "2026-11-25", false)).toBe("Due Fri, Dec 4");
    expect(dueText("2026-11-24", "2026-11-25", false)).toBe("Overdue by 1 day");
    expect(dueText("2026-11-20", "2026-11-25", false)).toBe("Overdue by 5 days");
    expect(dueText("2026-11-20", "2026-11-25", true)).toBe("Due Fri, Nov 20");
    expect(badgeText(0)).toBe("");
    expect(badgeText(7)).toBe("7");
    expect(badgeText(100)).toBe("99+");
    expect(initialsOf("Ravi M")).toBe("RM");
    expect(initialsOf("  ")).toBe("?");
    expect(firstWord("Ravi M")).toBe("Ravi");
  });

  it("links: only portal paths pass", () => {
    expect(portalPathOrNull("/tasks/1")).toBe("/tasks/1");
    expect(portalPathOrNull("https://evil.example")).toBeNull();
    expect(portalPathOrNull("//evil.example")).toBeNull();
    expect(portalPathOrNull("/\\evil.example")).toBeNull();
    expect(portalPathOrNull(null)).toBeNull();
  });

  it("captured pages become a one-line title and a description with the link first", () => {
    expect(captureTitle("  Spec   review\n notes ")).toBe("Spec review notes");
    const long = captureTitle("x".repeat(300));
    expect(long).toHaveLength(200);
    expect(long.endsWith("…")).toBe(true);
    expect(captureDescription({ url: "https://a.example/b", selection: "line one\nline two", note: "Check pricing page" })).toBe(
      "Saved from https://a.example/b\n\n> line one\n> line two\n\nCheck pricing page",
    );
  });
});

describe("legal-name redaction (EXT-10 last line)", () => {
  const re = needlePattern(["Qyzandra Vellacourt-Oxby", "Vellacourt-Oxby Qyzandra"])!;

  it("replaces whole legal names in every string, case-insensitively, across whitespace", () => {
    const { value, redactions } = redactWith(
      { title: "Call qyzandra  VELLACOURT-OXBY today", list: [{ by: "Vellacourt-Oxby Qyzandra" }], n: 3, ok: true, none: null },
      re,
    );
    expect(redactions).toBe(2);
    expect(value).toEqual({ title: `Call ${REDACTED_NAME} today`, list: [{ by: REDACTED_NAME }], n: 3, ok: true, none: null });
  });

  it("leaves work names, partial words and other text alone", () => {
    const input = { a: "Casey W", b: "Qyzandra", c: "XQyzandra Vellacourt-Oxbyz" };
    const { value, redactions } = redactWith(input, re);
    expect(redactions).toBe(0);
    expect(value).toEqual(input);
  });

  it("no needles, no pattern", () => {
    expect(needlePattern([])).toBeNull();
  });
});
