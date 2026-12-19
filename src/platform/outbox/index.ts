import "server-only";
import { and, asc, isNull, lte, sql, eq } from "drizzle-orm";
import { db, type DbOrTx } from "../db/client";
import { logger } from "../logger";
import { outbox } from "./schema";

export interface EnqueueOptions {
  /** Do not run before this instant. */
  startAfter?: Date;
  /**
   * pg-boss singleton key. It dedupes ONLY on queues declared with `policy: "short"` (one
   * queued job per key) or `"exclusive"` (one queued or running job per key) in their
   * JobDefinition; on a standard queue every send creates a job. Delivery is at least once
   * either way (the outbox may re-send after a crash), so handlers must claim their work
   * atomically.
   */
  singletonKey?: string;
}

/** Enqueue a background job transactionally (written to the outbox, dispatched by the worker). */
export async function enqueueJob(conn: DbOrTx, name: string, data: Record<string, unknown> = {}, opts: EnqueueOptions = {}) {
  await conn.insert(outbox).values({
    kind: "job",
    name,
    payload: data,
    availableAt: opts.startAfter ?? new Date(),
    singletonKey: opts.singletonKey ?? null,
  });
  await conn.execute(sql`select pg_notify('kw_outbox', '')`);
}

/** Publish a domain event transactionally; every subscriber of `topic` gets its own job. */
export async function publishEvent(conn: DbOrTx, topic: string, payload: Record<string, unknown> = {}) {
  await conn.insert(outbox).values({ kind: "event", name: topic, payload });
  await conn.execute(sql`select pg_notify('kw_outbox', '')`);
}

export interface OutboxSink {
  sendJob(name: string, data: Record<string, unknown>, opts: { startAfter?: Date; singletonKey?: string }): Promise<void>;
  sendEvent(topic: string, event: { id: string; topic: string; payload: Record<string, unknown>; createdAt: string }): Promise<void>;
}

/**
 * Move due outbox rows into the job system. Safe to run concurrently (SKIP LOCKED).
 * Returns the number of rows dispatched.
 */
export async function dispatchOutbox(sink: OutboxSink, batch = 50): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(outbox)
      .where(and(isNull(outbox.dispatchedAt), lte(outbox.availableAt, sql`now()`), sql`${outbox.attempts} < 20`))
      .orderBy(asc(outbox.availableAt))
      .limit(batch)
      .for("update", { skipLocked: true });
    let sent = 0;
    for (const row of rows) {
      try {
        if (row.kind === "job") {
          await sink.sendJob(row.name, row.payload, { singletonKey: row.singletonKey ?? undefined });
        } else {
          await sink.sendEvent(row.name, { id: row.id, topic: row.name, payload: row.payload, createdAt: row.createdAt.toISOString() });
        }
        await tx.update(outbox).set({ dispatchedAt: new Date(), attempts: row.attempts + 1 }).where(eq(outbox.id, row.id));
        sent++;
      } catch (err) {
        logger.error({ err, outboxId: row.id, name: row.name }, "outbox dispatch failed");
        await tx
          .update(outbox)
          .set({
            attempts: row.attempts + 1,
            lastError: String((err as Error)?.message ?? err).slice(0, 500),
            availableAt: new Date(Date.now() + Math.min(60_000 * 2 ** row.attempts, 3_600_000)),
          })
          .where(eq(outbox.id, row.id));
      }
    }
    return sent;
  });
}

/** Delete dispatched rows older than `days` (housekeeping job). */
export async function pruneOutbox(days = 14) {
  await db.delete(outbox).where(and(sql`${outbox.dispatchedAt} IS NOT NULL`, lte(outbox.dispatchedAt, new Date(Date.now() - days * 86_400_000))));
}
