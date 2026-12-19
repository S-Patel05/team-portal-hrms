/**
 * My space through the Chrome extension (ME-01, ME-05) against Postgres, through the real router:
 * the "myspace" scope is required, a connection only ever reaches its own person's space, writes
 * are audited without any content, and the time reader matches the portal's.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ExtResponse, TokenResponse } from "@/contracts/ext";
import { createTestDb, type TestDb } from "../helpers/db";
import { makeEmployee } from "../helpers/fixtures";
import { allowTestExtensions, auditRows, call, connect } from "../helpers/ext";

let t: TestDb;
let ids: { owner: string; other: string; admin: string };
let tok: { owner: TokenResponse; other: TokenResponse; admin: TokenResponse; tasksOnly: TokenResponse };

beforeAll(async () => {
  allowTestExtensions();
  t = await createTestDb();
  const o = await makeEmployee({ name: "Ivy Owner" });
  const c = await makeEmployee({ name: "Cara Other" });
  const a = await makeEmployee({ role: "super_admin", name: "Ravi Super" });
  ids = { owner: o.id, other: c.id, admin: a.id };
  tok = {
    owner: await connect(o.id),
    other: await connect(c.id),
    admin: await connect(a.id),
    tasksOnly: await connect(o.id, { scope: "tasks notifications" }),
  };
});
afterAll(() => t?.drop());
beforeEach(async () => {
  const { resetExtRateLimits } = await import("@/modules/devices/rate-limit");
  resetExtRateLimits();
});

describe("My space in the extension", () => {
  it("is offered only with the myspace scope", async () => {
    const me = await call<ExtResponse<"me">>("GET", "/me", { token: tok.owner.access_token });
    expect(me.json.can.myspace).toBe(true);
    const limited = await call<ExtResponse<"me">>("GET", "/me", { token: tok.tasksOnly.access_token });
    expect(limited.json.can.myspace).toBe(false);
    for (const [method, path, body] of [
      ["GET", "/myspace", undefined],
      ["POST", "/myspace/parse", { text: "tomorrow 3pm" }],
      ["POST", "/myspace/capture", { kind: "todo", text: "nope" }],
    ] as const) {
      const r = await call(method, path, { token: tok.tasksOnly.access_token, body });
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(r.json).toMatchObject({ error: { code: "insufficient_scope" } });
    }
  });

  it("reads the time like the portal and saves a private to-do with its reminder", async () => {
    const p = await call<ExtResponse<"myspaceParse">>("POST", "/myspace/parse", { token: tok.owner.access_token, body: { text: "Call the bank every Monday 9am" } });
    expect(p.status).toBe(200);
    expect(p.json.rest).toBe("Call the bank");
    expect(p.json.when).toMatchObject({ repeat: "weekly", time: "09:00", explicitTime: true });
    expect(p.json.when!.text).toMatch(/· Every week$/);

    const r = await call<ExtResponse<"myspaceCapture">>("POST", "/myspace/capture", {
      token: tok.owner.access_token,
      body: { kind: "todo", text: "Secret errand qq42 tomorrow 3pm", url: "https://example.com/page", selection: "selected words" },
    });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ kind: "todo", title: "Secret errand qq42", whenText: "Tomorrow, 3:00 PM" });
    expect(r.json.href).toBe(`/me?tab=todos&todo=${r.json.id}`);

    const g = await call<ExtResponse<"myspaceGet">>("GET", "/myspace", { token: tok.owner.access_token });
    expect(g.status).toBe(200);
    expect(g.json.reminders.map((x) => x.title)).toContain("Secret errand qq42");
  });

  it("a note keeps the page and the selection", async () => {
    const r = await call<ExtResponse<"myspaceCapture">>("POST", "/myspace/capture", {
      token: tok.owner.access_token,
      body: { kind: "note", text: "Article to read qq43", url: "https://example.com/article", selection: "a quote" },
    });
    expect(r.status).toBe(200);
    const svc = await import("@/modules/myspace/service");
    const { actorFor } = await import("../helpers/fixtures");
    const note = await svc.getNote(await actorFor(ids.owner), r.json.id);
    expect(note.sourceUrl).toBe("https://example.com/article");
    expect(note.excerpt).toContain("a quote");
  });

  it("a page saved as a private to-do keeps the due date picked in the extension", async () => {
    // The extension's page capture sends ignoreTime (keep the page title's words) with a picked day.
    const r = await call<ExtResponse<"myspaceCapture">>("POST", "/myspace/capture", {
      token: tok.owner.access_token,
      body: { kind: "todo", text: "Read this article qq46", url: "https://example.com/x", ignoreTime: true, when: { date: "2030-01-02", time: null, repeat: "none" } },
    });
    expect(r.status).toBe(200);
    expect(r.json.title).toBe("Read this article qq46");
    const svc = await import("@/modules/myspace/service");
    const { actorFor } = await import("../helpers/fixtures");
    expect(await svc.findTodo(await actorFor(ids.owner), r.json.id)).toMatchObject({ dueDate: "2030-01-02", view: "upcoming" });
  });

  it("nobody else's connection reaches the owner's items, not even a Super Admin's", async () => {
    const own = await call<ExtResponse<"myspaceCapture">>("POST", "/myspace/capture", { token: tok.owner.access_token, body: { kind: "todo", text: "Only mine qq44" } });
    for (const who of [tok.other, tok.admin]) {
      const g = await call<ExtResponse<"myspaceGet">>("GET", "/myspace", { token: who.access_token });
      expect(JSON.stringify(g.json)).not.toContain("qq4");
      const done = await call("POST", `/myspace/todos/${own.json.id}/done`, { token: who.access_token });
      expect(done.status).toBe(404);
    }
    const mine = await call<ExtResponse<"myspaceTodoDone">>("POST", `/myspace/todos/${own.json.id}/done`, { token: tok.owner.access_token });
    expect(mine.status).toBe(200);
    expect(mine.json.todo.done).toBe(true);
    const undo = await call<ExtResponse<"myspaceTodoReopen">>("POST", `/myspace/todos/${own.json.id}/reopen`, { token: tok.owner.access_token });
    expect(undo.json.todo.done).toBe(false);
  });

  it("remind me later and done on a reminder that went off", async () => {
    const svc = await import("@/modules/myspace/service");
    const rem = await import("@/modules/myspace/reminders");
    const { actorFor } = await import("../helpers/fixtures");
    const owner = await actorFor(ids.owner);
    const r = await svc.createReminder(owner, { title: "Went off qq45", date: "2031-02-03", time: "10:00" }, { now: new Date("2031-02-03T00:00:00Z") });
    await rem.deliverDue({ id: r.id, now: new Date(r.fireAt) });
    const g = await call<ExtResponse<"myspaceGet">>("GET", "/myspace", { token: tok.owner.access_token });
    expect(g.json.wentOff.map((x) => x.id)).toContain(r.id);
    const later = await call<ExtResponse<"myspaceReminderLater">>("POST", `/myspace/reminders/${r.id}/later`, { token: tok.owner.access_token, body: { choice: "1h" } });
    expect(later.status).toBe(200);
    expect(later.json.reminder.status).toBe("scheduled");
    const other = await call("POST", `/myspace/reminders/${r.id}/done`, { token: tok.other.access_token });
    expect(other.status).toBe(404);
    const done = await call<ExtResponse<"myspaceReminderDone">>("POST", `/myspace/reminders/${r.id}/done`, { token: tok.owner.access_token });
    expect(done.json.reminder.status).toBe("done");
  });

  it("every write is audited with its connection and without any content", async () => {
    const rows = (await auditRows({ actorEmployeeId: ids.owner })).filter((r) => r.action === "myspace.use" && r.outcome === "success");
    expect(rows.length).toBeGreaterThanOrEqual(4);
    for (const r of rows) {
      expect(r.entityType).toBe("employee");
      expect(r.entityId).toBe(ids.owner);
      expect(r.meta).toMatchObject({ via: "extension" });
      expect(JSON.stringify(r.meta)).not.toMatch(/qq4|example\.com|tomorrow/i);
    }
    const all = await auditRows({});
    expect(JSON.stringify(all.map((r) => [r.meta, r.entityId]))).not.toMatch(/qq4[0-9]/);
  });
});
