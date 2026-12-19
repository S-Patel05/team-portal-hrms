"use server";

/** Notification inbox + preference actions (PLAT-01/02), owner PEOPLE. Always scoped to the actor's own rows. */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";

const ids = z.array(z.string().uuid()).min(1).max(200);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time");

export const listNotificationsAction = defineAction({
  name: "notifications.list",
  input: z.object({
    filter: z.enum(["all", "unread", "archived"]).default("all"),
    category: z.string().max(40).nullable().optional(),
    cursor: z.string().max(200).nullable().optional(),
  }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.listNotifications(actor, input),
});

export const setNotificationsReadAction = defineAction({
  name: "notifications.read",
  input: z.object({ ids, read: z.boolean() }),
  handler: async ({ actor, input }) => {
    await svc.setRead(actor, input.ids, input.read);
    return { ok: true };
  },
});

export const markCategoryReadAction = defineAction({
  name: "notifications.read_all",
  input: z.object({ category: z.string().max(40).nullable() }),
  handler: async ({ actor, input }) => {
    await svc.markCategoryRead(actor, input.category);
    return { ok: true };
  },
});

export const setNotificationsArchivedAction = defineAction({
  name: "notifications.archive",
  input: z.object({ ids, archived: z.boolean() }),
  handler: async ({ actor, input }) => {
    await svc.setArchived(actor, input.ids, input.archived);
    return { ok: true };
  },
});

export const archiveAllReadAction = defineAction({
  name: "notifications.archive_read",
  input: z.object({}).optional(),
  handler: async ({ actor }) => ({ archived: await svc.archiveAllRead(actor) }),
});

export const setCategoryPreferenceAction = defineAction({
  name: "notifications.preference",
  input: z.object({ category: z.string().max(40), channel: z.enum(["inApp", "email"]), enabled: z.boolean() }),
  handler: async ({ actor, input }) => {
    await svc.setCategoryPreference(actor, input);
    return { ok: true };
  },
});

export const setQuietHoursAction = defineAction({
  name: "notifications.quiet_hours",
  input: z.object({ start: hhmm.nullable(), end: hhmm.nullable() }),
  handler: async ({ actor, input }) => {
    await svc.setQuietHours(actor, input);
    return { ok: true };
  },
});

// ── Devices: desktop + Web Push (NOTIF-02/03) ──────────────────────────────────────────

/** Server push status and this person's registered devices (`endpoint` marks the asking browser). */
export const getPushStatusAction = defineAction({
  name: "notifications.push.status",
  input: z.object({ endpoint: z.string().url().max(1024).nullable().optional() }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.pushStatus(actor, input.endpoint ?? null),
});

export const savePushSubscriptionAction = defineAction({
  name: "notifications.push.subscribe",
  input: z.object({
    endpoint: z.string().url().max(1024),
    keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    label: z.string().trim().max(80).optional(),
  }),
  handler: ({ actor, input }) => svc.subscribePush(actor, input),
});

/** Once per session: refresh this browser's existing registration (never enrols; see refreshPushSubscription). */
export const resyncPushSubscriptionAction = defineAction({
  name: "notifications.push.resync",
  input: z.object({
    endpoint: z.string().url().max(1024),
    keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    label: z.string().trim().max(80).optional(),
  }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.resyncPush(actor, input),
});

export const removePushSubscriptionAction = defineAction({
  name: "notifications.push.unsubscribe",
  input: z.union([z.object({ id: z.string().uuid() }), z.object({ endpoint: z.string().url().max(1024) })]),
  handler: async ({ actor, input }) => {
    await svc.unsubscribePush(actor, input);
    return { ok: true };
  },
});

/** Sends the person a test notification (in-app, toast, desktop and push on every device). */
export const sendTestNotificationAction = defineAction({
  name: "notifications.test",
  input: z.object({}).optional(),
  handler: ({ actor }) => svc.sendTestNotification(actor),
});

export const setThemeAction = defineAction({
  name: "preferences.theme",
  input: z.object({ theme: z.enum(svc.THEMES) }),
  handler: async ({ actor, input }) => {
    await svc.setMyTheme(actor, input.theme);
    return { ok: true };
  },
});
