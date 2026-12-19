import "server-only";
import { listNotifications, markCategoryRead, setRead } from "@/modules/notifications-ui/service";
import { unreadCount } from "@/platform/notifications";
import { portalPathOrNull } from "../format";
import type { ExtHandlers } from "../types";

/** The person's own notifications only (recipient = the person), like the portal inbox (EXT-07). */
export const notificationHandlers: Pick<ExtHandlers, "notificationsList" | "notificationsUnread" | "notificationsMark" | "notificationsMarkAll"> = {
  async notificationsList({ actor, query }) {
    const page = await listNotifications(actor, { filter: query.filter, cursor: query.cursor ?? null, limit: query.limit });
    return {
      items: page.items.map((n) => ({
        id: n.id,
        type: n.type,
        category: n.category,
        title: n.title,
        body: n.body,
        href: portalPathOrNull(n.href),
        createdAt: n.createdAt.toISOString(),
        read: n.readAt !== null,
        actorName: n.actorName,
      })),
      nextCursor: page.nextCursor,
      unread: page.counts.unread,
    };
  },

  async notificationsUnread({ actor }) {
    return { unread: await unreadCount(actor) };
  },

  async notificationsMark({ actor, body }) {
    await setRead(actor, body.ids, body.read);
    return { ok: true as const, unread: await unreadCount(actor) };
  },

  async notificationsMarkAll({ actor }) {
    await markCategoryRead(actor, null);
    return { ok: true as const, unread: await unreadCount(actor) };
  },
};
