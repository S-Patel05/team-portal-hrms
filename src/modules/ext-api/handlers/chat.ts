import "server-only";
import { listChannels } from "@/modules/chat/service";
import type { ExtHandlers } from "../types";

const MAX_CONVERSATIONS = 30;

/** Unread chat by conversation (the portal's chat badge, EXT-07). Titles only; no message text. */
export const chatHandlers: Pick<ExtHandlers, "chatUnread"> = {
  async chatUnread({ actor }) {
    const list = await listChannels(actor);
    const all = [...list.projects, ...list.teams, ...list.tasks, ...list.dms].filter((c) => c.unread > 0);
    all.sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
    return {
      total: list.unreadTotal,
      conversations: all.slice(0, MAX_CONVERSATIONS).map((c) => ({
        ref: c.ref,
        kind: c.kind,
        title: c.title,
        unread: c.unread,
        muted: c.muted,
        lastMessageAt: c.lastMessageAt,
        href: `/chat?c=${encodeURIComponent(c.ref)}`,
      })),
    };
  },
};
