import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { assertWritable, can } from "@/platform/authz/policy";
import { DomainError } from "@/platform/errors";
import { NOTIFICATION_CATEGORIES, getPreferences, hidePrivateFor, notify, setPreference, type NotificationCategory } from "@/platform/notifications";
import { listPushDevices, pushSettings, refreshPushSubscription, removePushSubscription, savePushSubscription } from "@/platform/notifications/push";
import { notifications } from "@/platform/notifications/schema";
import { uiPreferences } from "./schema";
import { publish, channels } from "@/platform/realtime/publish";
import type { Actor } from "@/platform/authz/actor";
import { getQuietHours, updateQuietHours } from "@/modules/org/services/people";

/**
 * Notification inbox UI (PLAT-01) and preferences (PLAT-02), owner PEOPLE. Every query is
 * scoped to the actor's own rows (recipient_id = actor), so no permission is needed.
 */
export type InboxFilter = "all" | "unread" | "archived";

export interface InboxPage {
  items: {
    id: string;
    type: string;
    category: string;
    title: string;
    body: string | null;
    href: string | null;
    createdAt: Date;
    readAt: Date | null;
    archivedAt: Date | null;
    actorName: string | null;
    actorPhotoUrl: string | null;
  }[];
  nextCursor: string | null;
  counts: { unread: number; all: number; archived: number; byCategory: Record<string, number> };
}

function encodeCursor(d: Date, id: string) {
  return Buffer.from(`${d.toISOString()}|${id}`).toString("base64url");
}
function decodeCursor(c: string): { at: Date; id: string } | null {
  try {
    const [iso, id] = Buffer.from(c, "base64url").toString("utf8").split("|");
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) || !id ? null : { at, id };
  } catch {
    return null;
  }
}

export async function listNotifications(actor: Actor, opts: { filter?: InboxFilter; category?: string | null; cursor?: string | null; limit?: number } = {}): Promise<InboxPage> {
  const filter = opts.filter ?? "all";
  const limit = Math.min(opts.limit ?? 30, 100);
  const cur = opts.cursor ? decodeCursor(opts.cursor) : null;
  const category = opts.category && opts.category in NOTIFICATION_CATEGORIES ? opts.category : null;
  const where = and(
    eq(notifications.recipientId, actor.employeeId),
    hidePrivateFor(actor),
    filter === "archived" ? isNotNull(notifications.archivedAt) : isNull(notifications.archivedAt),
    filter === "unread" ? isNull(notifications.readAt) : undefined,
    category ? eq(notifications.category, category) : undefined,
    cur ? or(lt(notifications.createdAt, cur.at), and(eq(notifications.createdAt, cur.at), lt(notifications.id, cur.id))) : undefined,
  );
  const actorName = sql<string | null>`(select display_name from employees a where a.id = ${notifications.actorId})`;
  const actorPhoto = sql<string | null>`(select photo_file_id::text from employees a where a.id = ${notifications.actorId})`;
  const [rows, counts] = await Promise.all([
    db
      .select({
        id: notifications.id,
        type: notifications.type,
        category: notifications.category,
        title: notifications.title,
        body: notifications.body,
        href: notifications.href,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
        archivedAt: notifications.archivedAt,
        actorName,
        actorPhoto,
      })
      .from(notifications)
      .where(where)
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit + 1),
    db
      .select({
        category: notifications.category,
        unread: sql<number>`count(*) filter (where ${notifications.readAt} is null and ${notifications.archivedAt} is null)::int`,
        all: sql<number>`count(*) filter (where ${notifications.archivedAt} is null)::int`,
        archived: sql<number>`count(*) filter (where ${notifications.archivedAt} is not null)::int`,
      })
      .from(notifications)
      .where(and(eq(notifications.recipientId, actor.employeeId), hidePrivateFor(actor)))
      .groupBy(notifications.category),
  ]);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(({ actorPhoto: p, ...r }) => ({ ...r, actorPhotoUrl: p ? `/api/files/${p}/avatar` : null })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null,
    counts: {
      unread: counts.reduce((s, c) => s + c.unread, 0),
      all: counts.reduce((s, c) => s + c.all, 0),
      archived: counts.reduce((s, c) => s + c.archived, 0),
      byCategory: Object.fromEntries(counts.map((c) => [c.category, c.unread])),
    },
  };
}

async function touch(actor: Actor) {
  await publish(db, channels.employee(actor.employeeId), { type: "notification.read" });
}

export async function setRead(actor: Actor, ids: string[], read: boolean) {
  assertWritable(actor);
  if (ids.length === 0) return;
  await db
    .update(notifications)
    .set({ readAt: read ? new Date() : null })
    .where(and(eq(notifications.recipientId, actor.employeeId), inArray(notifications.id, ids.slice(0, 200))));
  await touch(actor);
}

export async function markCategoryRead(actor: Actor, category: string | null) {
  assertWritable(actor);
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.recipientId, actor.employeeId), isNull(notifications.readAt), isNull(notifications.archivedAt), category ? eq(notifications.category, category) : undefined));
  await touch(actor);
}

export async function setArchived(actor: Actor, ids: string[], archived: boolean) {
  assertWritable(actor);
  if (ids.length === 0) return;
  await db
    .update(notifications)
    .set(archived ? { archivedAt: new Date(), readAt: sql`coalesce(${notifications.readAt}, now())` } : { archivedAt: null })
    .where(and(eq(notifications.recipientId, actor.employeeId), inArray(notifications.id, ids.slice(0, 200))));
  await touch(actor);
}

export async function archiveAllRead(actor: Actor) {
  assertWritable(actor);
  const res = await db
    .update(notifications)
    .set({ archivedAt: new Date() })
    .where(and(eq(notifications.recipientId, actor.employeeId), isNotNull(notifications.readAt), isNull(notifications.archivedAt)))
    .returning({ id: notifications.id });
  await touch(actor);
  return res.length;
}

// ------------------------------------------------------------------ preferences (PLAT-02)

export async function getNotificationSettings(actor: Actor) {
  const [prefs, quiet] = await Promise.all([getPreferences(actor), getQuietHours(actor)]);
  return { categories: prefs, quietHours: quiet };
}

export async function setCategoryPreference(actor: Actor, input: { category: string; channel: "inApp" | "email"; enabled: boolean }) {
  if (!(input.category in NOTIFICATION_CATEGORIES)) throw new DomainError("Unknown notification category.");
  if (input.category === "system") throw new DomainError("Account and security notices can’t be muted.");
  await setPreference(actor, input.category as NotificationCategory, input.channel, input.enabled);
}

export async function setQuietHours(actor: Actor, input: { start: string | null; end: string | null }) {
  await updateQuietHours(actor, input);
}

// ------------------------------------------------------------------ devices (NOTIF-02/03)

/**
 * Push status for Settings -> Notifications: whether the server can send Web Push (and why not),
 * the VAPID public key the browser subscribes with, and the person's own devices.
 */
export async function pushStatus(actor: Actor, currentEndpoint: string | null) {
  const s = pushSettings();
  const devices = await listPushDevices(actor, currentEndpoint);
  return {
    configured: s.configured,
    publicKey: s.publicKey,
    // Server configuration detail (env var names, commands) is for admins only; everyone else
    // gets the friendly "an admin needs to turn this on" sentence in the UI.
    problem: can(actor, "settings.manage") ? s.problem : null,
    devices: devices.map((d) => ({ ...d, createdAt: d.createdAt.toISOString(), lastSeenAt: d.lastSeenAt.toISOString(), lastSuccessAt: d.lastSuccessAt?.toISOString() ?? null })),
  };
}

export async function subscribePush(actor: Actor, input: { endpoint: string; keys: { p256dh: string; auth: string }; label?: string }) {
  return savePushSubscription(actor, input);
}

export async function resyncPush(actor: Actor, input: { endpoint: string; keys: { p256dh: string; auth: string }; label?: string }) {
  return { result: await refreshPushSubscription(actor, input) };
}

export async function unsubscribePush(actor: Actor, by: { id: string } | { endpoint: string }) {
  await removePushSubscription(actor, by);
}

/** A test notification to oneself (no actor, so `notify()` doesn't drop it as self-caused). */
export async function sendTestNotification(actor: Actor) {
  assertWritable(actor);
  const created = await notify({
    to: [actor.employeeId],
    type: "notifications.test",
    title: "Test notification",
    body: "Notifications reach you on this device.",
    href: "/notifications?tab=preferences",
    actorId: null,
    email: false,
  });
  return { created };
}

// ------------------------------------------------------------------ appearance (DIRECTION-V2 §5)

export const THEMES = ["light", "dark", "system"] as const;
export type ThemeChoice = (typeof THEMES)[number];

/** The person's saved theme, or null when they never chose one (then the browser's choice stands). */
export async function getMyTheme(actor: Actor): Promise<ThemeChoice | null> {
  const [row] = await db.select({ theme: uiPreferences.theme }).from(uiPreferences).where(eq(uiPreferences.employeeId, actor.employeeId)).limit(1);
  return row && (THEMES as readonly string[]).includes(row.theme) ? (row.theme as ThemeChoice) : null;
}

/** Save the theme for the signed-in person so it follows them to every device. Self only. */
export async function setMyTheme(actor: Actor, theme: ThemeChoice): Promise<void> {
  assertWritable(actor);
  await db
    .insert(uiPreferences)
    .values({ employeeId: actor.employeeId, theme })
    .onConflictDoUpdate({ target: uiPreferences.employeeId, set: { theme, updatedAt: new Date() } });
}
