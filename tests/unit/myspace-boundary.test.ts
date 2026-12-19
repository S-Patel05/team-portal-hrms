/**
 * ME-01: My space never reaches AI context, search, audit, reports, EOD prefill, exports or chat.
 * The import boundary is itself under test (lint rule), the privacy gate is pure and checked for
 * every kind of actor, and private notifications are hidden from "view as" by category.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ESLint } from "eslint";
import { fakeActor } from "../helpers/actor";
import { canUseMySpace, ownerOf } from "@/modules/myspace/access";
import { PRIVATE_CATEGORIES } from "@/platform/notifications/definitions";
import { allNotificationTypes } from "@/platform/notifications/types";
import { SHORTCUT_ACTIONS } from "@/platform/shortcuts/registry";
import { modulePaletteActions } from "@/modules/palette-registry";
import { NAV_ITEMS } from "@/config/nav";

const root = path.resolve(__dirname, "../..");
const eslint = new ESLint({ cwd: root });

async function violations(file: string, source: string): Promise<string[]> {
  const [res] = await eslint.lintText(source, { filePath: path.join(root, file) });
  return res.messages.filter((m) => m.ruleId === "no-restricted-imports").map((m) => m.message);
}

describe("My space import boundary", () => {
  it.each([
    ["src/modules/ai/context.ts", 'import { listNotes } from "@/modules/myspace/service";'],
    ["src/modules/engine/service.ts", 'import { myNotes } from "@/modules/myspace/schema";'],
    ["src/modules/generation/service.ts", 'import { listTodos } from "../myspace/service";'],
    ["src/modules/specs/service.ts", 'import { myTodos } from "@/modules/myspace/schema";'],
    ["src/modules/eod/service.ts", 'import { listTodos } from "@/modules/myspace/service";'],
    ["src/modules/audit-ui/service.ts", 'import { myReminders } from "@/modules/myspace/schema";'],
    ["src/modules/chat/service.ts", 'import { capture } from "@/modules/myspace/service";'],
    ["src/modules/exports/service.ts", 'import { getNote } from "@/modules/myspace/service";'],
    ["src/modules/org/service.ts", 'import { myNotes } from "@/modules/myspace/schema";'],
    ["src/platform/audit/index.ts", 'import { myNotes } from "../../modules/myspace/schema";'],
  ])("%s may not: %s", async (file, source) => {
    expect((await violations(file, source)).join("\n")).toMatch(/My space is private/);
  });

  it("the module itself, its page and the extension API may", async () => {
    expect(await violations("src/app/(app)/me/page.tsx", 'import { listTodos } from "@/modules/myspace/service";')).toEqual([]);
    expect(await violations("src/modules/ext-api/handlers/myspace.ts", 'import { capture } from "@/modules/myspace/service";')).toEqual([]);
  });
});

describe("the privacy gate", () => {
  const self = fakeActor("employee", { id: "e1" });
  it("lets the person in, signed in as themselves", () => {
    expect(canUseMySpace(self)).toBe(true);
    expect(ownerOf(self)).toBe("e1");
  });
  it("refuses every role while viewing as someone, and system actors", () => {
    for (const role of ["employee", "team_lead", "manager", "admin", "super_admin"] as const) {
      const v = { ...fakeActor(role, { id: "target" }), readOnly: true, impersonator: { employeeId: "x", name: "X" } };
      expect(canUseMySpace(v), role).toBe(false);
      expect(() => ownerOf(v)).toThrow(/private/);
    }
    expect(canUseMySpace({ ...self, kind: "system" })).toBe(false);
  });
  it("needs the myspace scope through the extension", () => {
    expect(canUseMySpace({ ...self, via: { kind: "extension", grantId: "g", scopes: ["tasks"] } })).toBe(false);
    expect(canUseMySpace({ ...self, via: { kind: "extension", grantId: "g", scopes: ["myspace"] } })).toBe(true);
  });
  it("there is no permission that opens someone else's space (it is keyed on the actor's own id)", () => {
    const superAdmin = fakeActor("super_admin", { id: "boss" });
    expect(ownerOf(superAdmin)).toBe("boss");
  });
});

describe("registrations", () => {
  it("reminders are a private, unmutable, never-emailed notification that ignores quiet hours unless asked", () => {
    const t = allNotificationTypes.find((x) => x.type === "myspace.reminder")!;
    expect(t).toMatchObject({ category: "personal", actionable: false, mandatory: true, bypassQuietHours: true });
    expect(PRIVATE_CATEGORIES).toContain("personal");
  });
  it("My space has a page, command bar actions and changeable shortcuts (ME-05, ME-06)", () => {
    expect(NAV_ITEMS.find((n) => n.href === "/me")).toMatchObject({ title: "My space", section: "daily" });
    for (const id of ["myspace.new-todo", "myspace.new-note", "myspace.remind-me"]) expect(modulePaletteActions.map((a) => a.id)).toContain(id);
    const ids = new Set(SHORTCUT_ACTIONS.map((a) => a.id));
    for (const id of ["nav.myspace", "create.todo", "create.note", "create.reminder", "myspace.quick-add", "myspace.search-notes"]) expect(ids).toContain(id);
  });
});
