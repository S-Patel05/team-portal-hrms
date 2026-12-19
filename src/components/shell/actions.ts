"use server";

import { and, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { defineAction } from "@/platform/http/action";
import { getInboxItem, listInbox, markRead, unreadCount } from "@/platform/notifications";
import { stopViewAs } from "@/platform/authz/grants";
import { countApprovalInbox } from "@/platform/approvals";
import { employees } from "@/modules/org/schema";

/** Shell data for the notifications bell (PLAT-01). */
export const getBellData = defineAction({
  name: "shell.bell",
  input: z.object({}).optional(),
  allowReadOnly: true,
  handler: async ({ actor }) => {
    const [items, unread, approvals] = await Promise.all([listInbox(actor, { limit: 12 }), unreadCount(actor), countApprovalInbox(actor)]);
    return {
      unread,
      approvals,
      items: items.map((n) => ({ ...n, createdAt: n.createdAt.toISOString(), readAt: n.readAt?.toISOString() ?? null })),
    };
  },
});

/** The toast for a live `notification.created` event (NOTIF-01): the actor's own rows only. */
export const getNotificationBrief = defineAction({
  name: "shell.notificationBrief",
  input: z.object({ id: z.string().uuid() }),
  allowReadOnly: true,
  handler: async ({ actor, input }) => {
    const n = await getInboxItem(actor, input.id);
    if (!n) return null;
    const href = n.href && n.href.startsWith("/") && !n.href.startsWith("//") ? n.href : null;
    return { id: n.id, type: n.type, category: n.category, title: n.title, body: n.body, href, unread: !n.readAt, actorName: n.actorName };
  },
});

export const markNotificationsRead = defineAction({
  name: "notifications.markRead",
  input: z.object({ ids: z.union([z.array(z.string().uuid()).max(200), z.literal("all")]) }),
  handler: async ({ actor, input }) => {
    await markRead(actor, input.ids);
    return { ok: true };
  },
});

/** People search for the command palette (requires people.read). */
export const searchPeople = defineAction({
  name: "shell.searchPeople",
  input: z.object({ q: z.string().trim().min(1).max(80) }),
  permission: "people.read",
  allowReadOnly: true,
  handler: async ({ input }) => {
    const like = `%${input.q.replace(/[%_]/g, "")}%`;
    return db
      .select({
        id: employees.id,
        name: employees.displayName,
        designation: employees.designation,
        code: employees.employeeCode,
        timezone: employees.timezone,
      })
      .from(employees)
      .where(
        and(
          eq(employees.status, "active"),
          or(ilike(employees.displayName, like), ilike(employees.designation, like), ilike(employees.employeeCode, like), ilike(employees.department, like)),
        ),
      )
      .limit(8);
  },
});

export const stopViewAsAction = defineAction({
  name: "impersonate.stop",
  input: z.object({}).optional(),
  allowReadOnly: true,
  handler: async ({ actor }) => {
    await stopViewAs(actor);
    return { ok: true };
  },
});
