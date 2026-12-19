/**
 * NOTIF-03 Web Push: inert without VAPID keys; subscription CRUD scoped to the person; endpoint
 * allowlist (SSRF); the push job respects read/archived, muted categories and quiet hours; the
 * payload is `{ v, id, type }` and nothing else; expired subscriptions are removed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import webpush from "web-push";
import { createTestDb, type TestDb } from "../helpers/db";
import { makeEmployee } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";
import type { PushSender } from "@/platform/notifications/push";

let t: TestDb;
let db: typeof import("@/platform/db/client").db;
let push: typeof import("@/platform/notifications/push");
let schema: typeof import("@/platform/notifications/schema");
let orgSchema: typeof import("@/modules/org/schema");
let outbox: typeof import("@/platform/outbox/schema").outbox;
let alice: Actor;
let bob: Actor;
const keys = webpush.generateVAPIDKeys();

const fcm = (n: string) => `https://fcm.googleapis.com/fcm/send/device-${n}`;
const sub = (n: string) => ({ endpoint: fcm(n), keys: { p256dh: `B${"A".repeat(86)}`, auth: "AAAAAAAAAAAAAAAAAAAAAA" }, label: `Chrome ${n}` });

async function setKeys(on: boolean) {
  if (on) {
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = "mailto:it@example.com";
  } else {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
  }
  (await import("@/platform/env")).resetEnvCache();
}

async function actorFor(id: string): Promise<Actor> {
  const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
  const a = await loadActorForEmployee(id, { userId: null, sessionId: null });
  if (!a) throw new Error("no actor");
  return a;
}

async function newNotification(to: Actor, from: Actor, title = "Leave request from Tobias") {
  const { notify, listInbox } = await import("@/platform/notifications");
  await notify({ to: [to.employeeId], actorId: from.employeeId, type: "leave.approval.reminder", title, body: "Annual leave, 3 days" });
  const [n] = await listInbox(to, { limit: 1 });
  return n!;
}

function recorder(result: (endpoint: string) => { statusCode: number } | Error = () => ({ statusCode: 201 })) {
  const calls: { endpoint: string; payload: string; options: Parameters<PushSender>[2] }[] = [];
  const sender: PushSender = async (s, payload, options) => {
    calls.push({ endpoint: s.endpoint, payload, options });
    const r = result(s.endpoint);
    if (r instanceof Error) throw r;
    return r;
  };
  return { calls, sender };
}

const httpError = (statusCode: number) => Object.assign(new Error(`push service said ${statusCode}`), { statusCode });

beforeAll(async () => {
  t = await createTestDb();
  db = (await import("@/platform/db/client")).db;
  push = await import("@/platform/notifications/push");
  schema = await import("@/platform/notifications/schema");
  orgSchema = await import("@/modules/org/schema");
  outbox = (await import("@/platform/outbox/schema")).outbox;
  const { loadCompanySettings } = await import("@/modules/settings/service");
  await loadCompanySettings();
  const a = await makeEmployee({ role: "employee", name: "Ivy A" });
  const b = await makeEmployee({ role: "manager", name: "Tobias Brandt" });
  // No quiet hours unless a test sets them (the default 21:00–08:00 would make this time-dependent).
  await db.update(orgSchema.employees).set({ quietHoursStart: null, quietHoursEnd: null }).where(eq(orgSchema.employees.id, a.id));
  await db.update(orgSchema.employees).set({ quietHoursStart: null, quietHoursEnd: null }).where(eq(orgSchema.employees.id, b.id));
  alice = await actorFor(a.id);
  bob = await actorFor(b.id);
});
afterAll(async () => {
  await setKeys(false);
  await t?.drop();
});
beforeEach(async () => {
  await setKeys(true);
  await db.delete(schema.pushSubscriptions);
});

describe("Web Push is inert without keys", () => {
  it("reports why, refuses subscriptions, enqueues nothing and sends nothing", async () => {
    await setKeys(false);
    const s = push.pushSettings();
    expect(s.configured).toBe(false);
    expect(s.problem).toMatch(/VAPID/);
    await expect(push.savePushSubscription(alice, sub("a1"))).rejects.toThrow(/VAPID|isn’t set up/);
    const n = await newNotification(alice, bob);
    const jobs = await db.select().from(outbox).where(eq(outbox.name, push.SEND_PUSH_JOB));
    expect(jobs.filter((j) => (j.payload as { notificationId?: string }).notificationId === n.id)).toHaveLength(0);
    const r = recorder();
    expect((await push.deliverPush(n.id, r.sender)).outcome).toBe("not-configured");
    expect(r.calls).toHaveLength(0);
  });

  it("flags a half-configured or malformed key pair", () => {
    expect(push.pushSettings({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: undefined, VAPID_SUBJECT: undefined, APP_URL: "http://localhost:3000" }).problem).toMatch(/VAPID_PRIVATE_KEY is missing/);
    expect(push.pushSettings({ VAPID_PUBLIC_KEY: "nope", VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: undefined, APP_URL: "http://localhost:3000" }).configured).toBe(false);
    expect(push.pushSettings({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: "ops@example.com", APP_URL: "http://localhost:3000" }).problem).toMatch(/VAPID_SUBJECT/);
    expect(push.pushSettings({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: undefined, APP_URL: "https://portal.example.com" })).toMatchObject({ configured: true, subject: "mailto:notifications@portal.example.com" });
  });
});

describe("push subscriptions: CRUD and authorization", () => {
  it("saves, lists only the person's own devices and marks the asking browser", async () => {
    await push.savePushSubscription(alice, sub("a1"));
    await push.savePushSubscription(alice, sub("a2"));
    await push.savePushSubscription(bob, sub("b1"));
    const mine = await push.listPushDevices(alice, fcm("a2"));
    expect(mine.map((d) => d.label).sort()).toEqual(["Chrome a1", "Chrome a2"]);
    expect(mine.find((d) => d.current)?.label).toBe("Chrome a2");
    expect((await push.listPushDevices(bob)).map((d) => d.label)).toEqual(["Chrome b1"]);
  });

  it("saving the same endpoint twice updates it in place", async () => {
    const one = await push.savePushSubscription(alice, sub("a1"));
    const two = await push.savePushSubscription(alice, { ...sub("a1"), label: "Edge on Windows" });
    expect(two.id).toBe(one.id);
    expect((await push.listPushDevices(alice)).map((d) => d.label)).toEqual(["Edge on Windows"]);
  });

  it("a browser registered by someone else moves to whoever saves it now", async () => {
    await push.savePushSubscription(alice, sub("shared"));
    await push.savePushSubscription(bob, sub("shared"));
    expect(await push.listPushDevices(alice)).toHaveLength(0);
    expect(await push.listPushDevices(bob)).toHaveLength(1);
  });

  it("only the owner can remove a device (someone else's id is not found)", async () => {
    const { id } = await push.savePushSubscription(alice, sub("a1"));
    await expect(push.removePushSubscription(bob, { id })).rejects.toThrow(/no longer registered/);
    expect(await push.listPushDevices(alice)).toHaveLength(1);
    await push.removePushSubscription(bob, { endpoint: fcm("a1") }); // silently a no-op
    expect(await push.listPushDevices(alice)).toHaveLength(1);
    await push.removePushSubscription(alice, { id });
    expect(await push.listPushDevices(alice)).toHaveLength(0);
  });

  it("refuses endpoints that are not a known push service (SSRF)", async () => {
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/x",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost:3000/api/admin",
      "https://fcm.googleapis.com.attacker.example/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
    ]) {
      await expect(push.savePushSubscription(alice, { ...sub("x"), endpoint }), endpoint).rejects.toThrow();
    }
    expect(push.pushEndpointProblem("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBeNull();
    expect(push.pushEndpointProblem("https://web.push.apple.com/QK1x")).toBeNull();
    expect(await push.listPushDevices(alice)).toHaveLength(0);
  });

  it("a read-only (view-as) session can't register or remove devices", async () => {
    const viewer = { ...alice, readOnly: true };
    await expect(push.savePushSubscription(viewer, sub("ro"))).rejects.toThrow();
    const { id } = await push.savePushSubscription(alice, sub("a1"));
    await expect(push.removePushSubscription(viewer, { id })).rejects.toThrow();
  });

  it("re-sync never enrols: own → ok, removed elsewhere → missing, another person's → other", async () => {
    expect(await push.refreshPushSubscription(alice, sub("a1"))).toBe("missing");
    expect(await push.listPushDevices(alice)).toHaveLength(0);
    await push.savePushSubscription(alice, sub("a1"));
    expect(await push.refreshPushSubscription(alice, sub("a1"))).toBe("ok");
    expect(await push.refreshPushSubscription(bob, sub("a1"))).toBe("other");
    expect(await push.listPushDevices(bob)).toHaveLength(0);
  });

  it("subscription rotation moves only the caller's own row", async () => {
    await push.savePushSubscription(alice, sub("old"));
    expect(await push.rotatePushSubscription(bob, fcm("old"), sub("new"))).toBe(false);
    expect(await push.rotatePushSubscription(alice, fcm("old"), sub("new"))).toBe(true);
    const [row] = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.employeeId, alice.employeeId));
    expect(row?.endpoint).toBe(fcm("new"));
  });
});

describe("push delivery", () => {
  it("notify() enqueues a push job only for recipients with a device", async () => {
    await push.savePushSubscription(alice, sub("a1"));
    const n = await newNotification(alice, bob);
    const { notify, listInbox } = await import("@/platform/notifications");
    await notify({ to: [bob.employeeId], actorId: alice.employeeId, type: "leave.approval.reminder", title: "For Tobias" });
    const [bobN] = await listInbox(bob, { limit: 1 });
    const jobs = (await db.select().from(outbox).where(eq(outbox.name, push.SEND_PUSH_JOB))).map((j) => (j.payload as { notificationId: string }).notificationId);
    expect(jobs).toContain(n.id);
    expect(jobs).not.toContain(bobN!.id);
  });

  it("no push jobs while seeding (notification emails disabled)", async () => {
    await push.savePushSubscription(alice, sub("a1"));
    const { withNotificationEmailsDisabled, notify, listInbox } = await import("@/platform/notifications");
    await withNotificationEmailsDisabled("seed", () => notify({ to: [alice.employeeId], actorId: bob.employeeId, type: "leave.approval.reminder", title: "Seeded" }));
    const [n] = await listInbox(alice, { limit: 1 });
    const jobs = (await db.select().from(outbox).where(eq(outbox.name, push.SEND_PUSH_JOB))).map((j) => (j.payload as { notificationId: string }).notificationId);
    expect(jobs).not.toContain(n!.id);
  });

  it("sends { v, id, type } and nothing else to every device, signed with the VAPID keys", async () => {
    await push.savePushSubscription(alice, sub("a1"));
    await push.savePushSubscription(alice, sub("a2"));
    const n = await newNotification(alice, bob, "Tobias Brandt sent PKR 250,000 for review");
    const r = recorder();
    const out = await push.deliverPush(n.id, r.sender);
    expect(out).toEqual({ outcome: "sent", sent: 2 });
    expect(r.calls.map((c) => c.endpoint).sort()).toEqual([fcm("a1"), fcm("a2")]);
    for (const c of r.calls) {
      expect(JSON.parse(c.payload)).toEqual({ v: 1, id: n.id, type: "leave.approval.reminder" });
      expect(c.payload).not.toMatch(/Tobias|250|Annual/);
      expect(c.options.vapidDetails.publicKey).toBe(keys.publicKey);
      expect(c.options.urgency).toBe("high");
    }
    const rows = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.employeeId, alice.employeeId));
    expect(rows.every((d) => d.lastSuccessAt)).toBe(true);
  });

  it("respects quiet hours", async () => {
    await push.savePushSubscription(alice, sub("a1"));
    const n = await newNotification(alice, bob);
    const hhmm = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: alice.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
    const now = Date.now();
    await db
      .update(orgSchema.employees)
      .set({ quietHoursStart: hhmm(new Date(now - 3_600_000)), quietHoursEnd: hhmm(new Date(now + 3_600_000)) })
      .where(eq(orgSchema.employees.id, alice.employeeId));
    const r = recorder();
    try {
      expect((await push.deliverPush(n.id, r.sender)).outcome).toBe("quiet");
      expect(r.calls).toHaveLength(0);
    } finally {
      await db.update(orgSchema.employees).set({ quietHoursStart: null, quietHoursEnd: null }).where(eq(orgSchema.employees.id, alice.employeeId));
    }
  });

  it("respects a muted category, and skips notifications already read", async () => {
    await push.savePushSubscription(alice, sub("a1"));
    const n = await newNotification(alice, bob);
    await db.insert(schema.notificationPreferences).values({ employeeId: alice.employeeId, category: "approvals", inApp: false, email: true });
    const r = recorder();
    expect((await push.deliverPush(n.id, r.sender)).outcome).toBe("muted");
    await db.delete(schema.notificationPreferences).where(and(eq(schema.notificationPreferences.employeeId, alice.employeeId), eq(schema.notificationPreferences.category, "approvals")));
    await db.update(schema.notifications).set({ readAt: new Date() }).where(eq(schema.notifications.id, n.id));
    expect((await push.deliverPush(n.id, r.sender)).outcome).toBe("read");
    expect(r.calls).toHaveLength(0);
  });

  it("removes a subscription the push service says is gone (410/404)", async () => {
    await push.savePushSubscription(alice, sub("gone"));
    await push.savePushSubscription(alice, sub("ok"));
    const n = await newNotification(alice, bob);
    const r = recorder((endpoint) => (endpoint === fcm("gone") ? httpError(410) : { statusCode: 201 }));
    expect(await push.deliverPush(n.id, r.sender)).toEqual({ outcome: "sent", sent: 1 });
    expect((await push.listPushDevices(alice)).map((d) => d.label)).toEqual(["Chrome ok"]);
  });

  it("a transient failure on every device throws (the job retries) and counts the failure", async () => {
    await push.savePushSubscription(alice, sub("a1"));
    const n = await newNotification(alice, bob);
    const r = recorder(() => httpError(503));
    await expect(push.deliverPush(n.id, r.sender)).rejects.toThrow(/503/);
    const [d] = await push.listPushDevices(alice);
    expect(d?.failing).toBe(true);
  });

  it("the service worker preview is the recipient's own, unarchived notification, with a safe link", async () => {
    const n = await newNotification(alice, bob, "Leave request from Tobias");
    const p = await push.pushPreview(alice, n.id);
    expect(p).toMatchObject({ id: n.id, title: "Leave request from Tobias", unread: true });
    expect(p.href.startsWith("/")).toBe(true);
    await expect(push.pushPreview(bob, n.id)).rejects.toThrow(/not found/i);
    await db.update(schema.notifications).set({ href: "https://evil.example/phish" }).where(eq(schema.notifications.id, n.id));
    expect((await push.pushPreview(alice, n.id)).href).toBe("/notifications");
    await db.update(schema.notifications).set({ archivedAt: new Date() }).where(eq(schema.notifications.id, n.id));
    await expect(push.pushPreview(alice, n.id)).rejects.toThrow(/not found/i);
  });
});
