import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "../db/client";
import { env, type Env } from "../env";
import { logger } from "../logger";
import { isInQuietHours } from "../time";
import { assertWritable } from "../authz/policy";
import type { Actor } from "../authz/actor";
import { DomainError, NotFoundError } from "../errors";
import { employees } from "@/modules/org/schema";
import { notificationPreferences, notifications, pushSubscriptions } from "./schema";
import { getNotificationType } from "./types";
import { hidePrivateFor } from "./private";

/**
 * Web Push (NOTIF-03). Inert unless VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY are set. A push carries
 * `{ id, type }` only (no titles, names, amounts): the service worker (public/sw.js) fetches what
 * to show from /api/notifications/push-preview over the signed-in session, so nothing readable
 * travels through the push service and a signed-out device shows a generic line.
 */
export const SEND_PUSH_JOB = "notifications.send-push";

export interface PushSettings {
  configured: boolean;
  publicKey: string | null;
  subject: string;
  /** Why push is off, in words an admin can act on (null when configured). */
  problem: string | null;
}

function b64urlBytes(value: string): number {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return -1;
  return Buffer.from(value, "base64url").length;
}

export function pushSettings(e: Pick<Env, "VAPID_PUBLIC_KEY" | "VAPID_PRIVATE_KEY" | "VAPID_SUBJECT" | "APP_URL"> = env()): PushSettings {
  const pub = e.VAPID_PUBLIC_KEY || null;
  const priv = e.VAPID_PRIVATE_KEY || null;
  const subject = e.VAPID_SUBJECT || `mailto:notifications@${hostOf(e.APP_URL)}`;
  const off = (problem: string): PushSettings => ({ configured: false, publicKey: null, subject, problem });
  if (!pub && !priv) return off("Web Push isn’t set up on this server: VAPID keys are missing (run `pnpm push:keys` and set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY).");
  if (!pub || !priv) return off(`Web Push is off: ${pub ? "VAPID_PRIVATE_KEY" : "VAPID_PUBLIC_KEY"} is missing.`);
  if (b64urlBytes(pub) !== 65) return off("Web Push is off: VAPID_PUBLIC_KEY isn’t a valid key (expected the URL-safe base64 public key from `pnpm push:keys`).");
  if (b64urlBytes(priv) !== 32) return off("Web Push is off: VAPID_PRIVATE_KEY isn’t a valid key (expected the URL-safe base64 private key from `pnpm push:keys`).");
  if (!/^(mailto:.+@.+|https:\/\/.+)$/.test(subject)) return off("Web Push is off: VAPID_SUBJECT must be a mailto: address or an https:// URL.");
  return { configured: true, publicKey: pub, subject, problem: null };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname || "localhost";
  } catch {
    return "localhost";
  }
}

/**
 * Push services browsers actually use. The endpoint is a URL the server will POST to, so it is
 * checked against this list (an attacker-chosen endpoint would make the worker call arbitrary
 * hosts: SSRF).
 */
const PUSH_HOSTS: (string | RegExp)[] = [
  "fcm.googleapis.com", // Chrome, Edge (Chromium), Opera, Samsung Internet
  "android.googleapis.com",
  "updates.push.services.mozilla.com", // Firefox
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  "web.push.apple.com", // Safari 16+
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/, // legacy Edge / Windows
];

export function pushEndpointProblem(endpoint: string): string | null {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return "That isn’t a push endpoint.";
  }
  if (u.protocol !== "https:") return "Push endpoints must use https.";
  if (u.username || u.password || (u.port && u.port !== "443")) return "That push endpoint isn’t allowed.";
  const host = u.hostname.toLowerCase();
  const known = PUSH_HOSTS.some((h) => (typeof h === "string" ? h === host : h.test(host)));
  return known ? null : "This browser’s push service isn’t supported.";
}

export const pushSubscriptionInput = z.object({
  endpoint: z.string().url().max(1024),
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/).min(80).max(120),
    auth: z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/).min(16).max(40),
  }),
  label: z.string().trim().max(80).optional(),
});

export interface PushDevice {
  id: string;
  label: string;
  createdAt: Date;
  lastSeenAt: Date;
  lastSuccessAt: Date | null;
  failing: boolean;
  /** Matches the endpoint the caller passed in (the browser asking). */
  current: boolean;
}

/**
 * Save (or refresh) this browser's subscription for the signed-in person. The same endpoint
 * signed in as someone else moves to the new person: a browser belongs to whoever uses it now,
 * and the previous person must not keep receiving pushes on it.
 */
export async function savePushSubscription(actor: Actor, raw: z.input<typeof pushSubscriptionInput>): Promise<{ id: string }> {
  assertWritable(actor);
  const settings = pushSettings();
  if (!settings.configured) throw new DomainError(settings.problem ?? "Web Push isn’t set up on this server.");
  const input = pushSubscriptionInput.parse(raw);
  const problem = pushEndpointProblem(input.endpoint);
  if (problem) throw new DomainError(problem, { endpoint: [problem] });
  const label = input.label || "This browser";
  const now = new Date();
  const [row] = await db
    .insert(pushSubscriptions)
    .values({ employeeId: actor.employeeId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, label, lastSeenAt: now })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { employeeId: actor.employeeId, p256dh: input.keys.p256dh, auth: input.keys.auth, label, lastSeenAt: now, failureCount: 0, lastFailureAt: null },
    })
    .returning({ id: pushSubscriptions.id });
  return { id: row!.id };
}

/**
 * The browser re-reports its subscription once per session. This never enrols a device: it only
 * refreshes a row this person already has. "missing" (removed from another device, or expired)
 * and "other" (the browser is registered to someone else who used it before) both tell the
 * browser to drop its local subscription, so a per-device opt-out made elsewhere sticks and
 * nobody is enrolled without clicking.
 */
export async function refreshPushSubscription(actor: Actor, raw: z.input<typeof pushSubscriptionInput>): Promise<"ok" | "missing" | "other" | "off"> {
  if (!pushSettings().configured) return "off";
  const input = pushSubscriptionInput.parse(raw);
  const [row] = await db.select({ id: pushSubscriptions.id, employeeId: pushSubscriptions.employeeId }).from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, input.endpoint)).limit(1);
  if (!row) return "missing";
  if (row.employeeId !== actor.employeeId) return "other";
  if (!actor.readOnly) {
    await db
      .update(pushSubscriptions)
      .set({ p256dh: input.keys.p256dh, auth: input.keys.auth, lastSeenAt: new Date(), ...(input.label ? { label: input.label } : {}) })
      .where(eq(pushSubscriptions.id, row.id));
  }
  return "ok";
}

/**
 * `pushsubscriptionchange` in the service worker: the browser replaced its endpoint. Moves the
 * caller's own row from `oldEndpoint` to the new subscription; anything else is a no-op.
 */
export async function rotatePushSubscription(actor: Actor, oldEndpoint: string, raw: z.input<typeof pushSubscriptionInput>): Promise<boolean> {
  assertWritable(actor);
  if (!pushSettings().configured) return false;
  const input = pushSubscriptionInput.parse(raw);
  if (pushEndpointProblem(input.endpoint)) return false;
  const rows = await db
    .update(pushSubscriptions)
    .set({ endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, lastSeenAt: new Date(), failureCount: 0, lastFailureAt: null })
    .where(and(eq(pushSubscriptions.endpoint, oldEndpoint), eq(pushSubscriptions.employeeId, actor.employeeId)))
    .returning({ id: pushSubscriptions.id })
    .catch(() => []);
  return rows.length > 0;
}

export async function listPushDevices(actor: Actor, currentEndpoint?: string | null): Promise<PushDevice[]> {
  const rows = await db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.employeeId, actor.employeeId))
    .orderBy(sql`${pushSubscriptions.lastSeenAt} desc`);
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    createdAt: r.createdAt,
    lastSeenAt: r.lastSeenAt,
    lastSuccessAt: r.lastSuccessAt,
    failing: r.failureCount > 0,
    current: !!currentEndpoint && r.endpoint === currentEndpoint,
  }));
}

/** Per-device opt-out. Only the person's own devices; someone else's id is "not found". */
export async function removePushSubscription(actor: Actor, by: { id: string } | { endpoint: string }): Promise<void> {
  assertWritable(actor);
  const match = "id" in by ? eq(pushSubscriptions.id, by.id) : eq(pushSubscriptions.endpoint, by.endpoint);
  const rows = await db
    .delete(pushSubscriptions)
    .where(and(match, eq(pushSubscriptions.employeeId, actor.employeeId)))
    .returning({ id: pushSubscriptions.id });
  if (rows.length === 0 && "id" in by) throw new NotFoundError("That device is no longer registered.");
}

/** Recipients (of `ids`) with at least one push device; one query per notify() batch. */
export async function employeesWithPush(conn: DbOrTx, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0 || !pushSettings().configured) return new Set();
  const rows = await conn.selectDistinct({ id: pushSubscriptions.employeeId }).from(pushSubscriptions).where(inArray(pushSubscriptions.employeeId, ids));
  return new Set(rows.map((r) => r.id));
}

/** The whole push payload. Ids and the type only, by design (tests/integration/push.db.test.ts). */
export function pushPayload(n: { id: string; type: string }): { v: 1; id: string; type: string } {
  return { v: 1, id: n.id, type: n.type };
}

const clip = (s: string | null, max: number) => (s && s.length > max ? `${s.slice(0, max - 1)}…` : s);
const safeHref = (href: string | null) => (href && href.startsWith("/") && !href.startsWith("//") ? href : "/notifications");

/**
 * What the service worker shows for a push: the recipient's own, unarchived notification only.
 * Titles and bodies are the in-app text (work names, never pricing or salary amounts: notify()).
 */
export async function pushPreview(actor: Actor, id: string) {
  const [n] = await db
    .select({ id: notifications.id, title: notifications.title, body: notifications.body, href: notifications.href, type: notifications.type, readAt: notifications.readAt })
    .from(notifications)
    // hidePrivateFor: someone viewing as the recipient never reads a My space reminder (ME-01).
    .where(and(eq(notifications.id, id), eq(notifications.recipientId, actor.employeeId), isNull(notifications.archivedAt), hidePrivateFor(actor)))
    .limit(1);
  if (!n) throw new NotFoundError("Notification not found.");
  return { id: n.id, type: n.type, title: clip(n.title, 120)!, body: clip(n.body, 180), href: safeHref(n.href), unread: !n.readAt };
}

export type PushOutcome = "sent" | "not-configured" | "gone" | "read" | "muted" | "quiet" | "inactive" | "no-devices";

export interface PushSender {
  (
    sub: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: { vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL: number; urgency: "normal" | "high"; topic?: string },
  ): Promise<{ statusCode: number }>;
}

async function defaultSender(): Promise<PushSender> {
  const mod = await import("web-push");
  const webpush = (mod as unknown as { default?: typeof mod }).default ?? mod;
  return (sub, payload, options) => webpush.sendNotification(sub, payload, options);
}

/**
 * Worker job body: send one notification to every device of its recipient, unless it was read
 * or archived already, the category is muted in the app, or the recipient is in quiet hours
 * (the notification still waits in the inbox, and actionable ones are emailed after quiet hours).
 * 404/410 from the push service means the browser dropped the subscription: the row is deleted.
 */
export async function deliverPush(notificationId: string, sender?: PushSender): Promise<{ outcome: PushOutcome; sent: number }> {
  const settings = pushSettings();
  if (!settings.configured) return { outcome: "not-configured", sent: 0 };
  const [n] = await db
    .select({
      id: notifications.id,
      type: notifications.type,
      category: notifications.category,
      recipientId: notifications.recipientId,
      readAt: notifications.readAt,
      archivedAt: notifications.archivedAt,
      status: employees.status,
      timezone: employees.timezone,
      qs: employees.quietHoursStart,
      qe: employees.quietHoursEnd,
    })
    .from(notifications)
    .innerJoin(employees, eq(employees.id, notifications.recipientId))
    .where(eq(notifications.id, notificationId))
    .limit(1);
  if (!n) return { outcome: "gone", sent: 0 };
  if (n.readAt || n.archivedAt) return { outcome: "read", sent: 0 };
  if (n.status !== "active") return { outcome: "inactive", sent: 0 };
  const def = getNotificationType(n.type);
  if (!def.mandatory) {
    const [pref] = await db
      .select({ inApp: notificationPreferences.inApp })
      .from(notificationPreferences)
      .where(and(eq(notificationPreferences.employeeId, n.recipientId), eq(notificationPreferences.category, n.category)))
      .limit(1);
    if (pref && !pref.inApp) return { outcome: "muted", sent: 0 };
  }
  if (!def.bypassQuietHours && n.qs && n.qe && isInQuietHours(new Date(), n.timezone, n.qs, n.qe)) return { outcome: "quiet", sent: 0 };

  const devices = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.employeeId, n.recipientId));
  if (devices.length === 0) return { outcome: "no-devices", sent: 0 };

  const send = sender ?? (await defaultSender());
  const payload = JSON.stringify(pushPayload(n));
  const urgency = def.actionable || def.mandatory ? "high" : "normal";
  let sent = 0;
  let transient: unknown = null;
  for (const d of devices) {
    try {
      await send({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, {
        vapidDetails: { subject: settings.subject, publicKey: settings.publicKey!, privateKey: env().VAPID_PRIVATE_KEY! },
        TTL: 12 * 3600,
        urgency,
        // Collapses repeats of the same notification while a device is offline.
        topic: n.id.replace(/-/g, "").slice(0, 32),
      });
      sent++;
      await db.update(pushSubscriptions).set({ lastSuccessAt: new Date(), failureCount: 0 }).where(eq(pushSubscriptions.id, d.id));
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, d.id));
        logger.info({ subscriptionId: d.id }, "push subscription expired; removed");
        continue;
      }
      await db
        .update(pushSubscriptions)
        .set({ lastFailureAt: new Date(), failureCount: sql`${pushSubscriptions.failureCount} + 1` })
        .where(eq(pushSubscriptions.id, d.id));
      logger.warn({ subscriptionId: d.id, status }, "push delivery failed");
      // 429 and 5xx are worth a retry; 400/401/403/413 are not (bad keys or payload).
      if (!status || status === 429 || status >= 500) transient = err;
    }
  }
  if (transient && sent === 0) throw transient;
  return { outcome: "sent", sent };
}
