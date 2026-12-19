/**
 * My space against Postgres (ME-01..05):
 *  - the privacy matrix: only the owner, signed in as themselves, reads or writes anything; a
 *    colleague, the owner's manager, an admin, a Super Admin, "view as", a system job and an
 *    extension connection without the My space scope are all refused or see nothing;
 *  - content never reaches audit rows, other people's inboxes, "view as" inboxes or EOD prefill;
 *  - reminders: durable scheduling through the outbox, exactly-once delivery (job, retry and
 *    sweep racing), repeat rules across the US daylight-saving change, "remind me later",
 *    quiet hours only when asked, and nothing for a to-do that is done.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../tests/helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let svc: typeof import("./service");
let rem: typeof import("./reminders");
let owner: Actor;
let ownerNy: Actor;
let colleague: Actor;
let manager: Actor;
let admin: Actor;
let superAdmin: Actor;

const SECRET = "Pick up the ring for Nora zq81x";
const NOTE_SECRET = "Salary talk notes vv93k";

async function q<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const { pool } = await import("@/platform/db/client");
  const r = await pool.query(text, params);
  return r.rows as T[];
}

function viewAs(target: Actor, by: Actor): Actor {
  return { ...target, readOnly: true, impersonator: { employeeId: by.employeeId, name: by.name } };
}

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  rem = await import("./reminders");
  const m = await makeEmployee({ role: "manager", name: "Tobias Manager" });
  const o = await makeEmployee({ name: "Ivy Owner", managerId: m.id });
  const ny = await makeEmployee({ name: "Nina York", timezone: "America/New_York" });
  const c = await makeEmployee({ name: "Cara Colleague", managerId: m.id });
  const a = await makeEmployee({ role: "admin", name: "Nora Admin" });
  const s = await makeEmployee({ role: "super_admin", name: "Ravi Super" });
  owner = await actorFor(o.id);
  ownerNy = await actorFor(ny.id);
  colleague = await actorFor(c.id);
  manager = await actorFor(m.id);
  admin = await actorFor(a.id);
  superAdmin = await actorFor(s.id);
});
afterAll(() => t?.drop());

describe("privacy matrix (ME-01)", () => {
  let todoId: string;
  let noteId: string;
  let reminderId: string;

  beforeAll(async () => {
    todoId = (await svc.createTodo(owner, { title: SECRET, dueDate: "2030-01-02" })).id;
    noteId = (await svc.createNote(owner, { title: "Private", text: NOTE_SECRET, tags: ["me"] })).id;
    reminderId = (await svc.createReminder(owner, { title: SECRET, date: "2030-01-02", time: "09:00" })).id;
  });

  it("the owner reads and writes their own space", async () => {
    expect((await svc.listTodos(owner, "upcoming")).map((x) => x.title)).toContain(SECRET);
    expect((await svc.getNote(owner, noteId)).excerpt).toContain(NOTE_SECRET);
    expect((await svc.listReminders(owner)).upcoming.map((r) => r.id)).toContain(reminderId);
    await svc.updateTodo(owner, { id: todoId, priority: "high" });
  });

  it.each([
    ["a colleague", () => colleague],
    ["the owner's manager", () => manager],
    ["an admin", () => admin],
    ["a Super Admin", () => superAdmin],
  ])("%s sees nothing and cannot touch a single row", async (_who, get) => {
    const other = get();
    expect(await svc.listTodos(other, "upcoming")).toEqual([]);
    expect(await svc.listNotes(other, { q: "vv93k" })).toEqual([]);
    expect((await svc.listReminders(other)).upcoming).toEqual([]);
    expect(await svc.findTodo(other, todoId)).toBeNull();
    // Someone else's id reads as "not found", never "forbidden" (it does not confirm the row exists).
    await expect(svc.getNote(other, noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.updateTodo(other, { id: todoId, title: "hijack" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.setTodoDone(other, todoId, true)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.deleteTodo(other, todoId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.updateNote(other, { id: noteId, title: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.remindLater(other, reminderId, "10m")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.restore(other, "todo", todoId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.createReminder(other, { title: "x", date: "2030-01-02", time: "09:00", todoId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.moveTodoToActionItems(other, todoId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("view as (even by a Super Admin) is refused outright, for reads and writes", async () => {
    for (const by of [superAdmin, admin, manager]) {
      const v = viewAs(owner, by);
      await expect(svc.listTodos(v, "upcoming")).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(svc.listNotes(v)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(svc.getNote(v, noteId)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(svc.listReminders(v)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(svc.glance(v)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(svc.createTodo(v, { title: "planted" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("system jobs and extension connections without the My space scope are refused", async () => {
    const { systemActor } = await import("@/platform/authz/system");
    await expect(svc.listTodos(systemActor(), "today")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const noScope: Actor = { ...owner, via: { kind: "extension", grantId: "g", scopes: ["tasks", "notifications"] } };
    await expect(svc.listTodos(noScope, "today")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const withScope: Actor = { ...owner, via: { kind: "extension", grantId: "g", scopes: ["myspace"] } };
    expect((await svc.listTodos(withScope, "upcoming")).map((x) => x.id)).toContain(todoId);
  });

  it("the Home card renders nothing while viewing as the owner", async () => {
    const { widgets } = await import("./widgets");
    const card = widgets.find((w) => w.id === "myspace.glance")!;
    expect(await card.render({ actor: viewAs(owner, superAdmin) })).toBeNull();
    expect(await card.render({ actor: owner })).not.toBeNull();
  });

  it("no audit row, outbox job or realtime payload carries the content", async () => {
    await svc.capture(owner, { kind: "todo", text: `${SECRET} tomorrow 3pm` });
    await svc.capture(owner, { kind: "note", text: `Title\n${NOTE_SECRET}` });
    const audit = await q<{ n: number }>(`select count(*)::int as n from audit_log where meta::text ilike any($1) or coalesce(entity_id, '') ilike any($1)`, [["%zq81x%", "%vv93k%"]]);
    expect(audit[0]!.n).toBe(0);
    const outbox = await q<{ n: number }>(`select count(*)::int as n from outbox where payload::text ilike any($1)`, [["%zq81x%", "%vv93k%"]]);
    expect(outbox[0]!.n).toBe(0);
    // No my_* id is ever an audit entity either.
    const ids = await q<{ n: number }>(`select count(*)::int as n from audit_log where entity_type like 'my_%' or action like 'myspace.%'`);
    expect(ids[0]!.n).toBe(0);
  });

  it("is not in the EOD report prefill (that reads Action items only)", async () => {
    const eod = await import("@/modules/eod/service");
    await svc.capture(owner, { kind: "todo", text: `${SECRET} today` });
    const day = await eod.getMyDay(owner).catch(() => null);
    expect(JSON.stringify(day ?? {})).not.toContain("zq81x");
  });
});

describe("reminder delivery (ME-04)", () => {
  it("is scheduled durably through the outbox and delivered exactly once", async () => {
    const now = new Date("2030-03-01T05:00:00Z");
    const r = await svc.createReminder(owner, { title: "Stretch zz1", date: "2030-03-01", time: "15:00" }, { now });
    const [job] = await q<{ name: string; singleton_key: string; available_at: Date; payload: Record<string, unknown> }>(
      `select name, singleton_key, available_at, payload from outbox where singleton_key like $1`,
      [`myspace-reminder:${r.id}:%`],
    );
    expect(job!.name).toBe("myspace.reminder.fire");
    expect(new Date(job!.available_at).toISOString()).toBe("2030-03-01T10:00:00.000Z");
    expect(job!.payload).toEqual({ reminderId: r.id, seq: 1 });

    // Not yet due.
    expect((await rem.deliverDue({ id: r.id, seq: 1, now: new Date("2030-03-01T09:59:00Z") })).delivered).toBe(0);
    // The job, a retry of the job and the sweep all run at once: one notification.
    const at = new Date("2030-03-01T10:00:05Z");
    const results = await Promise.all([rem.deliverDue({ id: r.id, seq: 1, now: at }), rem.deliverDue({ id: r.id, seq: 1, now: at }), rem.deliverDue({ now: at })]);
    // (The sweep may also deliver other people's due reminders; this one went out once in total.)
    expect(results[0]!.delivered + results[1]!.delivered).toBeLessThanOrEqual(1);
    const notes = await q<{ type: string; category: string; title: string; href: string }>(`select type, category, title, href from notifications where entity_id = $1`, [r.id]);
    expect(notes).toEqual([{ type: "myspace.reminder", category: "personal", title: "Stretch zz1", href: `/me?tab=reminders&r=${r.id}` }]);
    const [row] = await q<{ status: string; seq: number }>(`select status, seq from my_reminders where id = $1`, [r.id]);
    expect(row).toEqual({ status: "fired", seq: 2 });
    // An old job (seq 1) arriving after a restart finds nothing to do.
    expect((await rem.deliverDue({ id: r.id, seq: 1, now: new Date("2030-03-01T11:00:00Z") })).delivered).toBe(0);
  });

  it("the sweep delivers what no job did (worker down, job lost)", async () => {
    const now = new Date("2030-03-02T05:00:00Z");
    const r = await svc.createReminder(owner, { title: "Lost job zz2", date: "2030-03-02", time: "11:00" }, { now });
    await q(`delete from outbox where singleton_key like $1`, [`myspace-reminder:${r.id}:%`]);
    const out = await rem.deliverDue({ now: new Date("2030-03-02T09:00:00Z") });
    expect(out.delivered).toBeGreaterThanOrEqual(1);
    expect((await q(`select 1 from notifications where entity_id = $1`, [r.id])).length).toBe(1);
  });

  it("a daily 9:00 AM New York reminder stays at 9:00 AM across the November change", async () => {
    const start = new Date("2030-10-31T12:00:00Z"); // Thu 31 Oct 2030, 8:00 AM EDT
    const r = await svc.createReminder(ownerNy, { title: "Standup zz3", date: "2030-10-31", time: "09:00", repeat: "daily" }, { now: start });
    expect(r.fireAt).toBe("2030-10-31T13:00:00.000Z");
    const fired: string[] = [];
    let at = new Date(r.fireAt);
    for (let i = 0; i < 4; i++) {
      await rem.deliverDue({ id: r.id, now: at });
      const [row] = await q<{ fire_at: Date }>(`select fire_at from my_reminders where id = $1`, [r.id]);
      fired.push(at.toISOString());
      at = new Date(row!.fire_at);
    }
    // US clocks go back on Sun 3 Nov 2030: 13:00 UTC (EDT) becomes 14:00 UTC (EST).
    expect(fired).toEqual(["2030-10-31T13:00:00.000Z", "2030-11-01T13:00:00.000Z", "2030-11-02T13:00:00.000Z", "2030-11-03T14:00:00.000Z"]);
    expect((await q(`select 1 from notifications where entity_id = $1`, [r.id])).length).toBe(4);
  });

  it("weekdays skip the weekend; monthly keeps its day", async () => {
    const fri = new Date("2030-03-08T03:00:00Z"); // Fri 8 Mar 2030, 8:00 AM PKT
    const w = await svc.createReminder(owner, { title: "Timesheet zz4", date: "2030-03-08", time: "17:00", repeat: "weekdays" }, { now: fri });
    await rem.deliverDue({ id: w.id, now: new Date(w.fireAt) });
    const [next] = await q<{ fire_at: Date }>(`select fire_at from my_reminders where id = $1`, [w.id]);
    expect(new Date(next!.fire_at).toISOString()).toBe("2030-03-11T12:00:00.000Z"); // Mon 5:00 PM PKT
  });

  it("remind me later: 10 minutes, then the series carries on where it was", async () => {
    const now = new Date("2030-04-01T03:00:00Z");
    const r = await svc.createReminder(owner, { title: "Water zz5", date: "2030-04-01", time: "09:00", repeat: "daily" }, { now });
    const first = new Date(r.fireAt); // 04:00 UTC
    await rem.deliverDue({ id: r.id, now: first });
    const later = await svc.remindLater(owner, r.id, "10m", { now: new Date(first.getTime() + 60_000) });
    expect(later.fireAt).toBe(new Date(first.getTime() + 11 * 60_000).toISOString());
    // The bell item for the occurrence is read once "later" is chosen.
    const unread = await q(`select 1 from notifications where entity_id = $1 and read_at is null`, [r.id]);
    expect(unread.length).toBe(0);
    await rem.deliverDue({ id: r.id, now: new Date(later.fireAt) });
    const [row] = await q<{ fire_at: Date; due_at: Date; status: string }>(`select fire_at, due_at, status from my_reminders where id = $1`, [r.id]);
    // Back on the series: tomorrow 9:00 AM PKT, not "10 minutes after the snooze".
    expect(new Date(row!.fire_at).toISOString()).toBe("2030-04-02T04:00:00.000Z");
    expect(row!.status).toBe("scheduled");
    expect((await q(`select 1 from notifications where entity_id = $1`, [r.id])).length).toBe(2);
  });

  it("remind me later works on a one-off that already went off; tomorrow means 9:00 AM in the owner's zone", async () => {
    const now = new Date("2030-04-05T03:00:00Z");
    const r = await svc.createReminder(ownerNy, { title: "Call zz6", date: "2030-04-05", time: "10:00" }, { now });
    await rem.deliverDue({ id: r.id, now: new Date(r.fireAt) });
    const later = await svc.remindLater(ownerNy, r.id, "tomorrow", { now: new Date(r.fireAt) });
    expect(later.status).toBe("scheduled");
    expect(later.fireAt).toBe("2030-04-06T13:00:00.000Z"); // 9:00 AM EDT
  });

  it("quiet hours hold a reminder only when the owner ticked it", async () => {
    // Quiet hours 21:00–08:00 PKT (the default).
    const now = new Date("2030-05-01T03:00:00Z");
    const polite = await svc.createReminder(owner, { title: "Polite zz7", date: "2030-05-01", time: "22:00", respectQuietHours: true }, { now });
    const loud = await svc.createReminder(owner, { title: "Loud zz8", date: "2030-05-01", time: "22:00" }, { now });
    const at = new Date("2030-05-01T17:00:00Z"); // 10:00 PM PKT
    const out = await rem.deliverDue({ now: at });
    expect(out.deferred).toBeGreaterThanOrEqual(1);
    expect((await q(`select 1 from notifications where entity_id = $1`, [loud.id])).length).toBe(1);
    expect((await q(`select 1 from notifications where entity_id = $1`, [polite.id])).length).toBe(0);
    const [row] = await q<{ fire_at: Date }>(`select fire_at from my_reminders where id = $1`, [polite.id]);
    expect(new Date(row!.fire_at).toISOString()).toBe("2030-05-02T03:00:00.000Z"); // 8:00 AM PKT
    await rem.deliverDue({ id: polite.id, now: new Date(row!.fire_at) });
    expect((await q(`select 1 from notifications where entity_id = $1`, [polite.id])).length).toBe(1);
  });

  it("a reminder on a to-do that is done (or deleted) does not go off", async () => {
    const now = new Date("2030-06-01T03:00:00Z");
    const todo = await svc.createTodo(owner, { title: "Pay bill zz9", dueDate: "2030-06-01" });
    const r = await svc.createReminder(owner, { title: todo.title, date: "2030-06-01", time: "12:00", todoId: todo.id }, { now });
    await svc.setTodoDone(owner, todo.id, true);
    // Ticking it off stops the reminder there and then (it no longer shows as coming up).
    expect((await svc.listReminders(owner)).upcoming.map((x) => x.id)).not.toContain(r.id);
    const out = await rem.deliverDue({ id: r.id, now: new Date(r.fireAt) });
    expect(out.delivered).toBe(0);
    expect((await q(`select 1 from notifications where entity_id = $1`, [r.id])).length).toBe(0);
  });

  it("a one-off in the past is refused; deleting then undoing reschedules it", async () => {
    await expect(svc.createReminder(owner, { title: "Too late", date: "2020-01-01", time: "09:00" })).rejects.toMatchObject({ code: "DOMAIN" });
    const r = await svc.createReminder(owner, { title: "Undo me", date: "2031-01-01", time: "09:00" });
    await svc.deleteReminder(owner, r.id);
    expect((await svc.listReminders(owner)).upcoming.map((x) => x.id)).not.toContain(r.id);
    await svc.restore(owner, "reminder", r.id);
    expect((await svc.listReminders(owner)).upcoming.map((x) => x.id)).toContain(r.id);
  });
});

describe("reminders follow the person's time zone (ME-04)", () => {
  it("re-anchors a series when the zone changes: same wall time, new instants", async () => {
    const { actorFor, makeEmployee } = await import("../../../tests/helpers/fixtures");
    const e = await makeEmployee({ name: "Santos Travels" });
    const me = await actorFor(e.id);
    const now = new Date("2030-02-03T12:00:00Z"); // Sun 3 Feb 2030, 5:00 PM PKT
    const r = await svc.createReminder(me, { title: "Daily zz10", date: "2030-02-04", time: "09:00", repeat: "daily" }, { now });
    expect(r.fireAt).toBe("2030-02-04T04:00:00.000Z"); // 9:00 AM PKT
    await q(`update employees set timezone = 'America/New_York' where id = $1`, [e.id]);

    // At delivery time the old zone's instant is not used: it moves to 9:00 AM New York.
    const out = await rem.deliverDue({ id: r.id, now: new Date("2030-02-04T04:00:05Z") });
    expect(out.delivered).toBe(0);
    const [row] = await q<{ fire_at: Date; timezone: string }>(`select fire_at, timezone from my_reminders where id = $1`, [r.id]);
    expect(row!.timezone).toBe("America/New_York");
    expect(new Date(row!.fire_at).toISOString()).toBe("2030-02-04T14:00:00.000Z"); // 9:00 AM EST
    expect((await q(`select 1 from notifications where entity_id = $1`, [r.id])).length).toBe(0);

    // And the screen agrees with itself: 9:00 AM in the time field and in the words.
    const ny = await actorFor(e.id);
    const [item] = (await svc.listReminders(ny)).upcoming.filter((x) => x.id === r.id);
    expect(item!.time).toBe("09:00");
    expect(item!.when).toContain("9:00 AM");
  });

  it("the sweep re-anchors every series whose owner changed zone", async () => {
    const { actorFor, makeEmployee } = await import("../../../tests/helpers/fixtures");
    const e = await makeEmployee({ name: "Mina Moves" });
    const me = await actorFor(e.id);
    const now = new Date("2030-02-03T12:00:00Z");
    const r = await svc.createReminder(me, { title: "Weekly zz11", date: "2030-02-11", time: "10:00", repeat: "weekly" }, { now });
    await q(`update employees set timezone = 'America/New_York' where id = $1`, [e.id]);
    expect(await rem.reanchorZones({ now })).toBeGreaterThanOrEqual(1);
    const [row] = await q<{ fire_at: Date }>(`select fire_at from my_reminders where id = $1`, [r.id]);
    expect(new Date(row!.fire_at).toISOString()).toBe("2030-02-11T15:00:00.000Z"); // Mon 11 Feb, 10:00 AM EST
  });
});

describe("reminders in the inbox stay private (ME-01, ME-04)", () => {
  it("someone viewing as the owner never sees My space notifications", async () => {
    const now = new Date("2030-07-01T03:00:00Z");
    const r = await svc.createReminder(owner, { title: "Secret reminder zq81x", date: "2030-07-01", time: "10:00" }, { now });
    await rem.deliverDue({ id: r.id, now: new Date(r.fireAt) });
    const { listInbox, getInboxItem, unreadCount } = await import("@/platform/notifications");
    const { listNotifications } = await import("@/modules/notifications-ui/service");
    const [n] = await q<{ id: string }>(`select id from notifications where entity_id = $1`, [r.id]);

    expect((await listInbox(owner)).map((x) => x.id)).toContain(n!.id);
    expect(await getInboxItem(owner, n!.id)).not.toBeNull();

    const v = viewAs(owner, superAdmin);
    expect((await listInbox(v)).map((x) => x.title).join(" ")).not.toContain("zq81x");
    expect(await getInboxItem(v, n!.id)).toBeNull();
    expect(await unreadCount(v)).toBeLessThan(await unreadCount(owner));
    // The push preview (the service worker's read path) is closed to "view as" too.
    const { pushPreview } = await import("@/platform/notifications/push");
    expect((await pushPreview(owner, n!.id)).title).toContain("zq81x");
    await expect(pushPreview(v, n!.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    // A "view as" stream drops My space pings and private notification ids.
    const { hiddenFromViewAs } = await import("@/platform/notifications");
    expect(hiddenFromViewAs({ type: "myspace.changed" })).toBe(true);
    expect(hiddenFromViewAs({ type: "notification.created", private: true })).toBe(true);
    expect(hiddenFromViewAs({ type: "notification.created" })).toBe(false);
    const page = await listNotifications(v, { filter: "all" });
    expect(page.items.map((x) => x.title).join(" ")).not.toContain("zq81x");
    expect(page.counts.byCategory.personal ?? 0).toBe(0);
  });
});

describe("to-dos (ME-02)", () => {
  it("views, reorder with one write, done with undo, and Move to Action items", async () => {
    const a = await svc.createTodo(ownerNy, { title: "A" });
    const b = await svc.createTodo(ownerNy, { title: "B" });
    const c = await svc.createTodo(ownerNy, { title: "C" });
    // Newest first in Someday.
    expect((await svc.listTodos(ownerNy, "someday")).map((x) => x.title)).toEqual(["C", "B", "A"]);
    // Drag A between C and B.
    await svc.moveTodo(ownerNy, { id: a.id, beforeId: c.id, afterId: b.id });
    expect((await svc.listTodos(ownerNy, "someday")).map((x) => x.title)).toEqual(["C", "A", "B"]);
    await svc.setTodoDone(ownerNy, b.id, true);
    expect((await svc.listTodos(ownerNy, "done")).map((x) => x.title)).toContain("B");
    await svc.setTodoDone(ownerNy, b.id, false);
    expect((await svc.listTodos(ownerNy, "someday")).map((x) => x.title)).toContain("B");

    const moved = await svc.moveTodoToActionItems(ownerNy, c.id);
    const tasks = await import("@/modules/tasks/service");
    const item = await tasks.getItem(ownerNy, moved.actionItemId);
    expect(item.title).toBe("C");
    expect((await svc.listTodos(ownerNy, "someday")).map((x) => x.title)).not.toContain("C");
    // A moved to-do cannot be restored next to its Action item.
    await expect(svc.restore(ownerNy, "todo", c.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("Move to Action items happens once, even when two requests race", async () => {
    const t = await svc.createTodo(ownerNy, { title: "dup-move qq7" });
    const results = await Promise.allSettled([svc.moveTodoToActionItems(ownerNy, t.id), svc.moveTodoToActionItems(ownerNy, t.id)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const [n] = await q<{ n: number }>(`select count(*)::int as n from action_items where title = 'dup-move qq7'`);
    expect(n!.n).toBe(1);
  });

  it("a repeating to-do comes back for its next occurrence when ticked off; Undo puts it back", async () => {
    const now = new Date("2030-01-10T04:00:00Z"); // Thu 10 Jan 2030, 9:00 AM PKT
    const r = await svc.capture(owner, { kind: "todo", text: "Water plants every Monday 9am" }, { now });
    expect(r).toMatchObject({ title: "Water plants", repeat: "Every week" });
    expect(await svc.findTodo(owner, r.id)).toMatchObject({ dueDate: "2030-01-14", dueTime: "09:00" });
    const [rid] = await q<{ id: string }>(`select id from my_reminders where todo_id = $1`, [r.id]);

    // Ticked off on Sunday, before it went off: done for this Monday, back for the next one.
    const sun = new Date("2030-01-13T10:00:00Z");
    const done = await svc.setTodoDone(owner, r.id, true, { now: sun });
    expect(done).toMatchObject({ completedAt: null, dueDate: "2030-01-21", previousDue: "2030-01-14" });
    expect(done.next).toMatch(/Mon 21 Jan/);
    let [row] = await q<{ status: string; fire_at: Date }>(`select status, fire_at from my_reminders where id = $1`, [rid!.id]);
    expect(row).toMatchObject({ status: "scheduled" });
    expect(new Date(row!.fire_at).toISOString()).toBe("2030-01-21T04:00:00.000Z");

    // Undo: back on Monday the 14th, reminder too.
    await svc.setTodoDone(owner, r.id, false, { now: sun, rollBackTo: "2030-01-14" });
    expect(await svc.findTodo(owner, r.id)).toMatchObject({ dueDate: "2030-01-14", completedAt: null });
    [row] = await q<{ status: string; fire_at: Date }>(`select status, fire_at from my_reminders where id = $1`, [rid!.id]);
    expect(new Date(row!.fire_at).toISOString()).toBe("2030-01-14T04:00:00.000Z");

    // It goes off on Monday, then is ticked off: the series carries on, and so does the to-do.
    await rem.deliverDue({ id: rid!.id, now: new Date("2030-01-14T04:00:05Z") });
    const after = await svc.setTodoDone(owner, r.id, true, { now: new Date("2030-01-14T06:00:00Z") });
    expect(after).toMatchObject({ completedAt: null, dueDate: "2030-01-21" });
    [row] = await q<{ status: string; fire_at: Date }>(`select status, fire_at from my_reminders where id = $1`, [rid!.id]);
    expect(row).toMatchObject({ status: "scheduled" });
    expect(new Date(row!.fire_at).toISOString()).toBe("2030-01-21T04:00:00.000Z");
  });

  it("deleting a to-do or a note takes its reminders with it, and Undo brings them back", async () => {
    const now = new Date();
    const todo = await svc.createTodo(owner, { title: "deleted-todo-x" });
    const r1 = await svc.createReminder(owner, { title: "deleted-todo-x", date: "2031-11-28", time: "09:00", todoId: todo.id }, { now });
    await svc.deleteTodo(owner, todo.id);
    expect((await svc.listReminders(owner)).upcoming.map((x) => x.id)).not.toContain(r1.id);
    expect((await svc.glance(owner)).nextReminder?.id).not.toBe(r1.id);
    await svc.restore(owner, "todo", todo.id);
    expect((await svc.listReminders(owner)).upcoming.map((x) => x.id)).toContain(r1.id);

    const note = await svc.createNote(owner, { title: "deleted-note-x", text: "x" });
    const r2 = await svc.createReminder(owner, { title: "deleted-note-x", date: "2031-11-28", time: "10:00", noteId: note.id }, { now });
    await svc.deleteNote(owner, note.id);
    expect((await svc.listReminders(owner)).upcoming.map((x) => x.id)).not.toContain(r2.id);
    await svc.restore(owner, "note", note.id);
    expect((await svc.listReminders(owner)).upcoming.map((x) => x.id)).toContain(r2.id);

    // Reopening a done to-do brings its (still future) reminder back.
    await svc.setTodoDone(owner, todo.id, true);
    expect((await svc.listReminders(owner)).upcoming.map((x) => x.id)).not.toContain(r1.id);
    await svc.setTodoDone(owner, todo.id, false);
    expect((await svc.listReminders(owner)).upcoming.map((x) => x.id)).toContain(r1.id);
  });

  it("quick capture reads the time words and keeps a title without them", async () => {
    const now = new Date("2030-08-01T03:00:00Z"); // Thu, 8:00 AM PKT
    const r = await svc.capture(owner, { kind: "todo", text: "Call the bank tomorrow 3pm" }, { now });
    expect(r.title).toBe("Call the bank");
    expect(r.when).toBe("Tomorrow, 3:00 PM");
    const todo = await svc.findTodo(owner, r.id);
    expect(todo).toMatchObject({ dueDate: "2030-08-02", dueTime: "15:00" });
    const ignored = await svc.capture(owner, { kind: "todo", text: "Read chapter 3pm notes", ignoreTime: true }, { now });
    expect(ignored.title).toBe("Read chapter 3pm notes");
    await expect(svc.capture(owner, { kind: "reminder", text: "no time here" }, { now })).rejects.toMatchObject({ code: "DOMAIN" });
  });

  it("a time that has passed is said plainly, not swallowed", async () => {
    const now = new Date("2030-08-05T10:00:00Z"); // 3:00 PM PKT
    const r = await svc.capture(owner, { kind: "todo", text: "Report", when: { date: "2030-08-05", time: "09:00", repeat: "none" } }, { now });
    expect(r.message).toBe("To-do added · due today, 9:00 AM. No reminder: that time has passed.");
  });

  it("a due date picked alongside ignoreTime (the extension's page capture) is kept", async () => {
    const r = await svc.capture(owner, { kind: "todo", text: "Read this article 3pm", sourceUrl: "https://example.com/x", ignoreTime: true, when: { date: "2030-01-02", time: null, repeat: "none" } });
    expect(r.title).toBe("Read this article 3pm");
    expect(await svc.findTodo(owner, r.id)).toMatchObject({ dueDate: "2030-01-02", dueTime: null });
  });
});

describe("notes (ME-03)", () => {
  it("full-text search, tags, pin first, hide, autosave conflicts, and safe documents", async () => {
    const a = await svc.createNote(ownerNy, { title: "Kickoff", text: "Discuss the onboarding flow with Morgan", tags: ["Work"] });
    await svc.createNote(ownerNy, { title: "Groceries", text: "eggs, milk" });
    expect((await svc.listNotes(ownerNy, { q: "onboarding" })).map((n) => n.id)).toEqual([a.id]);
    expect((await svc.listNotes(ownerNy, { tag: "work" })).map((n) => n.id)).toEqual([a.id]);
    expect(await svc.noteTags(ownerNy)).toContain("work");

    const v1 = (await svc.getNote(ownerNy, a.id)).version;
    const saved = await svc.updateNote(ownerNy, { id: a.id, version: v1, pinned: true });
    expect((await svc.listNotes(ownerNy))[0]!.id).toBe(a.id);
    await expect(svc.updateNote(ownerNy, { id: a.id, version: v1, title: "stale" })).rejects.toMatchObject({ code: "CONFLICT" });
    await svc.updateNote(ownerNy, {
      id: a.id,
      version: saved.version,
      body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "bad", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }] }, { type: "script" }] },
    });
    const doc = JSON.stringify((await svc.getNote(ownerNy, a.id)).body);
    expect(doc).not.toContain("javascript:");
    expect(doc).not.toContain("script");

    await svc.setNoteHidden(ownerNy, a.id, true);
    expect((await svc.listNotes(ownerNy)).map((n) => n.id)).not.toContain(a.id);
    expect((await svc.listNotes(ownerNy, { hidden: true })).map((n) => n.id)).toContain(a.id);
  });
});
