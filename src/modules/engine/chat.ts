import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import type { Actor } from "@/platform/authz/actor";
import { ConflictError, DomainError } from "@/platform/errors";
import { publish } from "@/platform/realtime/publish";
import { employees } from "@/modules/org/schema";
import { assertProjectAccess } from "@/modules/clients/service";
import { engineChatMessages, engineRuns } from "./schema";
import { assertTeamTextClean } from "@/modules/ai/egress";
import { cancelRun, createRun, projectChannel } from "./runs";

/**
 * Project chat with the engine (ENG-03). The transcript is saved message by message and
 * attributed: user messages to their author, engine replies to the model and the person
 * who asked. Replies are generated in the worker as a `chat_reply` run and streamed live.
 */

export const MAX_CHAT_MESSAGE = 8_000;

export interface ChatMessageView {
  id: string;
  role: "user" | "assistant" | "notice";
  content: string;
  status: "complete" | "streaming" | "failed" | "stopped";
  authorId: string | null;
  authorName: string | null;
  authorPhotoFileId: string | null;
  model: string | null;
  provider: string | null;
  runId: string | null;
  createdAt: Date;
}

export async function listChatMessages(actor: Actor, projectId: string, opts: { limit?: number } = {}): Promise<ChatMessageView[]> {
  await assertProjectAccess(actor, projectId, "read");
  const rows = await db
    .select({
      id: engineChatMessages.id,
      role: engineChatMessages.role,
      content: engineChatMessages.content,
      status: engineChatMessages.status,
      authorId: engineChatMessages.authorId,
      authorName: employees.displayName,
      authorPhotoFileId: employees.photoFileId,
      model: engineChatMessages.model,
      provider: engineChatMessages.provider,
      runId: engineChatMessages.runId,
      createdAt: engineChatMessages.createdAt,
    })
    .from(engineChatMessages)
    .leftJoin(employees, eq(employees.id, engineChatMessages.authorId))
    .where(eq(engineChatMessages.projectId, projectId))
    // A question and its reply placeholder are written in one transaction and share created_at
    // (now() is the transaction start); the app-generated UUIDv7 id keeps them in order.
    .orderBy(desc(engineChatMessages.createdAt), desc(engineChatMessages.id))
    .limit(opts.limit ?? 200);
  return rows.reverse();
}

export async function sendChatMessage(actor: Actor, projectId: string, content: string) {
  await assertProjectAccess(actor, projectId, "contribute");
  const text = content.replace(/\r\n?/g, "\n").trim();
  if (!text) throw new DomainError("Write a message first.");
  if (text.length > MAX_CHAT_MESSAGE) throw new DomainError(`Keep messages under ${MAX_CHAT_MESSAGE.toLocaleString()} characters; add long material as a source instead.`);
  // Chat goes to the AI: no staff legal name, no stored price (BUILD-CONTRACT §9, PROP-04).
  await assertTeamTextClean(projectId, { content: text });
  const [streaming] = await db
    .select({ id: engineChatMessages.id })
    .from(engineChatMessages)
    .where(and(eq(engineChatMessages.projectId, projectId), eq(engineChatMessages.status, "streaming")))
    .limit(1);
  if (streaming) throw new ConflictError("The engine is still answering. Wait for it to finish or stop it.");

  return db.transaction(async (tx) => {
    const [userMsg] = await tx.insert(engineChatMessages).values({ projectId, role: "user", authorId: actor.employeeId, content: text }).returning();
    const [reply] = await tx
      .insert(engineChatMessages)
      .values({ projectId, role: "assistant", authorId: actor.employeeId, content: "", status: "streaming", replyToId: userMsg.id })
      .returning();
    const run = await createRun(tx, {
      projectId,
      kind: "chat_reply",
      title: "Chat reply",
      requestedBy: actor.employeeId,
      input: { userMessageId: userMsg.id, replyMessageId: reply.id },
      steps: [{ key: "reply", label: "Answer from the project’s sources" }],
    });
    await tx.update(engineChatMessages).set({ runId: run.id }).where(eq(engineChatMessages.id, reply.id));
    await audit(actor, "engine.chat.message", { type: "project", id: projectId }, { messageId: userMsg.id, runId: run.id }, { tx });
    await publish(tx, projectChannel(projectId), { type: "chat.changed" });
    return { userMessageId: userMsg.id, replyMessageId: reply.id, runId: run.id };
  });
}

/** Stop the in-flight reply (cancels its run; the worker aborts the AI call). */
export async function stopChatReply(actor: Actor, projectId: string) {
  await assertProjectAccess(actor, projectId, "contribute");
  const [msg] = await db
    .select({ id: engineChatMessages.id, runId: engineChatMessages.runId })
    .from(engineChatMessages)
    .where(and(eq(engineChatMessages.projectId, projectId), eq(engineChatMessages.status, "streaming")))
    .limit(1);
  if (!msg) return;
  if (msg.runId) {
    const [run] = await db.select({ status: engineRuns.status }).from(engineRuns).where(eq(engineRuns.id, msg.runId));
    if (run && ["queued", "running"].includes(run.status)) {
      await cancelRun(actor, msg.runId);
    }
  }
  await db
    .update(engineChatMessages)
    .set({ status: "stopped" })
    .where(and(eq(engineChatMessages.id, msg.id), inArray(engineChatMessages.status, ["streaming"])));
  await publish(db, projectChannel(projectId), { type: "chat.changed" });
}

/**
 * Trim a chronological transcript to at most `limit` turns for a provider request. The window
 * always starts on a user turn: the Messages API rejects a conversation whose first message is
 * the assistant's (400), which a plain `slice(-limit)` produces on every other turn once the
 * history is longer than the window.
 */
export function promptWindow<T extends { role: string }>(turns: readonly T[], limit: number): T[] {
  const out = turns.slice(-Math.max(1, limit));
  while (out.length > 0 && out[0].role !== "user") out.shift();
  return out;
}

/** History for the writer prompt: completed user/engine turns, oldest first, starting on a user turn. */
export async function chatHistoryForPrompt(projectId: string, upToMessageId: string, limit = 30) {
  const rows = await db
    .select({
      id: engineChatMessages.id,
      role: engineChatMessages.role,
      content: engineChatMessages.content,
      status: engineChatMessages.status,
      createdAt: engineChatMessages.createdAt,
      authorName: employees.displayName,
    })
    .from(engineChatMessages)
    .leftJoin(employees, eq(employees.id, engineChatMessages.authorId))
    .where(eq(engineChatMessages.projectId, projectId))
    .orderBy(asc(engineChatMessages.createdAt), asc(engineChatMessages.id));
  const idx = rows.findIndex((r) => r.id === upToMessageId);
  const upto = idx >= 0 ? rows.slice(0, idx + 1) : rows;
  return promptWindow(
    upto.filter((r) => r.role !== "notice" && (r.role === "user" || (r.status === "complete" && r.content))),
    limit,
  );
}
