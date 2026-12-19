"use server";

/**
 * Module "chat" server actions (defineAction: auth + zod + read-only guard). Every row rule
 * (who can read, post, moderate) is enforced in the service against the channel's subject.
 * Attachments upload through `POST /api/chat/attachments` (larger than the action body limit).
 */
import { z } from "zod";
import { and, asc, eq, ilike, ne } from "drizzle-orm";
import { defineAction } from "@/platform/http/action";
import { db } from "@/platform/db/client";
import { employees } from "@/modules/org/schema";
import { parseChannelRef } from "./policy";
import { MAX_MESSAGE_LENGTH } from "./format";
import * as svc from "./service";

const uuid = z.string().uuid();
const refSchema = z.string().max(80).transform((v, ctx) => {
  const ref = parseChannelRef(v);
  if (!ref) {
    ctx.addIssue({ code: "custom", message: "Unknown conversation" });
    return z.NEVER;
  }
  return ref;
});

export const getChatChannels = defineAction({
  name: "chat.channels",
  input: z.object({}).optional(),
  allowReadOnly: true,
  handler: ({ actor }) => svc.listChannels(actor),
});

export const getChatUnread = defineAction({
  name: "chat.unread",
  input: z.object({}).optional(),
  allowReadOnly: true,
  handler: async ({ actor }) => ({ total: await svc.unreadTotal(actor) }),
});

export const openChatChannel = defineAction({
  name: "chat.open",
  input: z.object({ ref: refSchema }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.openChannel(actor, input.ref),
});

export const getChatMessages = defineAction({
  name: "chat.messages",
  input: z.object({ channelId: uuid, before: z.string().max(80).nullish(), limit: z.number().int().min(1).max(100).optional() }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.listMessages(actor, input.channelId, { before: input.before, limit: input.limit }),
});

export const getChatMessage = defineAction({
  name: "chat.message",
  input: z.object({ messageId: uuid }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.getMessage(actor, input.messageId),
});

export const sendChatMessage = defineAction({
  name: "chat.send",
  input: z.object({ channelId: uuid, body: z.string().max(MAX_MESSAGE_LENGTH + 200), attachmentIds: z.array(uuid).max(10).optional() }),
  handler: ({ actor, input }) => svc.postMessage(actor, input),
});

export const editChatMessage = defineAction({
  name: "chat.edit",
  input: z.object({ messageId: uuid, body: z.string().max(MAX_MESSAGE_LENGTH + 200) }),
  handler: ({ actor, input }) => svc.editMessage(actor, input),
});

export const deleteChatMessage = defineAction({
  name: "chat.delete",
  input: z.object({ messageId: uuid }),
  handler: async ({ actor, input }) => {
    await svc.deleteMessage(actor, input.messageId);
    return { id: input.messageId };
  },
});

export const toggleChatReaction = defineAction({
  name: "chat.react",
  input: z.object({ messageId: uuid, emoji: z.string().min(1).max(16) }),
  handler: ({ actor, input }) => svc.toggleReaction(actor, input),
});

export const markChatRead = defineAction({
  name: "chat.read",
  input: z.object({ channelId: uuid }),
  allowReadOnly: true,
  handler: async ({ actor, input }) => {
    await svc.markChannelRead(actor, input.channelId);
    return { ok: true };
  },
});

export const sendChatTyping = defineAction({
  name: "chat.typing",
  input: z.object({ channelId: uuid }),
  handler: async ({ actor, input }) => {
    await svc.sendTyping(actor, input.channelId);
    return { ok: true };
  },
});

export const setChatWatching = defineAction({
  name: "chat.watch",
  input: z.object({ channelId: uuid, watching: z.boolean() }),
  handler: async ({ actor, input }) => {
    await svc.setWatching(actor, input.channelId, input.watching);
    return { watching: input.watching };
  },
});

export const setChatMuted = defineAction({
  name: "chat.mute",
  input: z.object({ channelId: uuid, muted: z.boolean() }),
  handler: async ({ actor, input }) => {
    await svc.setMuted(actor, input.channelId, input.muted);
    return { muted: input.muted };
  },
});

export const searchChatMessages = defineAction({
  name: "chat.search",
  input: z.object({ q: z.string().trim().min(2).max(120), channelId: uuid.optional() }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.searchMessages(actor, input.q, { channelId: input.channelId }),
});

/** Signed, short-lived download / inline-preview URL, minted on demand (PITFALLS B2). */
export const getChatAttachmentUrl = defineAction({
  name: "chat.attachment.url",
  input: z.object({ fileId: uuid, inline: z.boolean().optional() }),
  allowReadOnly: true,
  handler: async ({ actor, input }) => ({ url: await svc.attachmentUrl(actor, input.fileId, Boolean(input.inline)) }),
});

/** Colleagues to start a direct message with (work names only). */
export const findChatPeople = defineAction({
  name: "chat.people",
  input: z.object({ q: z.string().trim().max(60).optional() }),
  permission: "people.read",
  allowReadOnly: true,
  handler: async ({ actor, input }) => {
    const rows = await db
      .select({ id: employees.id, name: employees.displayName, designation: employees.designation, photo: employees.photoFileId })
      .from(employees)
      .where(and(eq(employees.status, "active"), ne(employees.id, actor.employeeId), input.q ? ilike(employees.displayName, `%${input.q.replace(/[\\%_]/g, "\\$&")}%`) : undefined))
      .orderBy(asc(employees.displayName))
      .limit(20);
    return rows.map((r) => ({ id: r.id, name: r.name, designation: r.designation, image: r.photo ? `/api/files/${r.photo}/avatar` : null }));
  },
});
