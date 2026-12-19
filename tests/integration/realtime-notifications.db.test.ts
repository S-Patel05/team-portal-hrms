/**
 * NOTIF-01/05: publish → client receipt over the shell SSE stream (/api/realtime), with payload
 * hygiene (ids and types only: no titles, names or amounts travel on the stream) and channel
 * isolation (one person's notifications never reach another's stream).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { makeEmployee } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

const state = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/platform/authz", () => ({ getActor: async () => state.actor }));

let t: TestDb;
let recipient: Actor;
let sender: Actor;

async function sessionFor(employeeId: string, userId: string): Promise<Actor> {
  const { db } = await import("@/platform/db/client");
  const { sessions } = await import("@/modules/identity/schema");
  const { newId } = await import("@/platform/ids");
  const sessionId = newId();
  await db.insert(sessions).values({ id: sessionId, token: `tok-${sessionId}`, userId, expiresAt: new Date(Date.now() + 86_400_000) });
  const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
  const a = await loadActorForEmployee(employeeId, { userId, sessionId });
  if (!a) throw new Error("no actor");
  return a;
}

interface Received {
  channel: string;
  data: Record<string, unknown> & { type: string };
}

/** Open the shell stream as `actor`; resolves once it is subscribed ("ready"). */
async function openStream(actor: Actor) {
  state.actor = actor;
  const { GET } = await import("@/app/api/realtime/route");
  const res = await GET(new Request("http://localhost/api/realtime"));
  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const messages: { at: number; msg: Received }[] = [];
  let ready = false;
  const pump = (async () => {
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done) return;
      buf += dec.decode(value);
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const frame = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const event = /^event: (.+)$/m.exec(frame)?.[1];
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        if (event === "ready") ready = true;
        if (event === "message" && data) messages.push({ at: Date.now(), msg: JSON.parse(data) as Received });
      }
    }
  })();
  const deadline = Date.now() + 5000;
  while (!ready && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  expect(ready).toBe(true);
  const raw = () => messages.map((m) => JSON.stringify(m.msg)).join("\n");
  const waitFor = async (pred: (m: Received) => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      const hit = messages.find((m) => pred(m.msg));
      if (hit) return hit;
      if (Date.now() > end) return null;
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const close = async () => {
    await reader.cancel().catch(() => undefined);
    await pump;
  };
  return { messages, raw, waitFor, close };
}

beforeAll(async () => {
  t = await createTestDb();
  const { loadCompanySettings } = await import("@/modules/settings/service");
  await loadCompanySettings();
  const a = await makeEmployee({ role: "employee", name: "Ivy A" });
  const b = await makeEmployee({ role: "manager", name: "Tobias Brandt" });
  recipient = await sessionFor(a.id, a.userId!);
  sender = await sessionFor(b.id, b.userId!);
});
afterAll(async () => {
  await t?.drop();
});

describe("shell realtime stream (NOTIF-01)", () => {
  it("a notification created by another person reaches the recipient within 3 s, ids and type only", async () => {
    const s = await openStream(recipient);
    const { notify } = await import("@/platform/notifications");
    const t0 = Date.now();
    await notify({ to: [recipient.employeeId], actorId: sender.employeeId, type: "tasks.assigned", title: "TITLE_CANARY_4417 for Ivy", body: "BODY_CANARY_4417 PKR 250,000" });
    const hit = await s.waitFor((m) => m.data.type === "notification.created");
    await s.close();
    expect(hit, "notification.created not received").not.toBeNull();
    expect(hit!.at - t0).toBeLessThan(3000);
    expect(hit!.msg.channel).toBe(`employee:${recipient.employeeId}`);
    expect(Object.keys(hit!.msg.data).sort()).toEqual(["id", "type"]);
    expect(s.raw()).not.toMatch(/CANARY|250,000|Ivy|Tobias/);
  });

  it("someone else's notifications never arrive on this stream", async () => {
    const s = await openStream(recipient);
    const { notify } = await import("@/platform/notifications");
    await notify({ to: [sender.employeeId], actorId: recipient.employeeId, type: "tasks.assigned", title: "For Tobias only" });
    const hit = await s.waitFor((m) => m.data.type === "notification.created", 1200);
    await s.close();
    expect(hit).toBeNull();
  });

  it("marking read in one tab tells the person's other tabs (bell and inbox refresh)", async () => {
    const s = await openStream(recipient);
    const { markRead } = await import("@/platform/notifications");
    await markRead(recipient, "all");
    const hit = await s.waitFor((m) => m.data.type === "notification.read");
    await s.close();
    expect(hit).not.toBeNull();
  });

  it("the toast brief is the recipient's own row only", async () => {
    const { notify, getInboxItem, listInbox } = await import("@/platform/notifications");
    await notify({ to: [recipient.employeeId], actorId: sender.employeeId, type: "tasks.assigned", title: "Brief check" });
    // Pick the row by title: an earlier test's notification can share the same created_at.
    const mine = (await listInbox(recipient, { limit: 20 })).find((i) => i.title === "Brief check");
    expect((await getInboxItem(recipient, mine!.id))?.title).toBe("Brief check");
    expect(await getInboxItem(sender, mine!.id)).toBeNull();
  });
});

describe("live lists (NOTIF-05)", () => {
  it("task changes publish { type, id, kind } on the tasks channel, never the title", async () => {
    const s = await openStream(recipient);
    const tasks = await import("@/modules/tasks/service");
    const { id } = await tasks.createItem(sender, { title: "TASK_CANARY_9921 payroll export", priority: "high", assignee: { type: "employee", employeeId: recipient.employeeId } });
    const changed = await s.waitFor((m) => m.channel === "tasks" && m.data.type === "task.changed" && m.data.id === id);
    expect(changed, "task.changed not received").not.toBeNull();
    expect(Object.keys(changed!.msg.data).sort()).toEqual(["id", "kind", "type"]);
    await tasks.setStatus(recipient, { id, status: "in_progress" });
    const status = await s.waitFor((m) => m.channel === "tasks" && m.data.id === id && m.data.kind === "status_changed");
    expect(status).not.toBeNull();
    await s.close();
    expect(s.raw()).not.toContain("TASK_CANARY_9921");
  });

  it("approval changes reach the approvals channel with an id only", async () => {
    const { publish, channels } = await import("@/platform/realtime/publish");
    const { db } = await import("@/platform/db/client");
    const s = await openStream(recipient);
    await publish(db, channels.approvals, { type: "approval.updated", id: "00000000-0000-7000-8000-000000000123" });
    const hit = await s.waitFor((m) => m.channel === "approvals");
    await s.close();
    expect(hit?.msg.data).toEqual({ type: "approval.updated", id: "00000000-0000-7000-8000-000000000123" });
  });

  it("publish refuses large payloads (ids only)", async () => {
    const { publish } = await import("@/platform/realtime/publish");
    const { db } = await import("@/platform/db/client");
    await expect(publish(db, "org", { type: "x", blob: "a".repeat(8000) })).rejects.toThrow(/ids only/);
  });
});
