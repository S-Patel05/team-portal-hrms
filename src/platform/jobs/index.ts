import "server-only";
import { db, type DbOrTx } from "../db/client";
import { enqueueJob, publishEvent, type EnqueueOptions } from "../outbox";

export type { JobDefinition, EventSubscriber, OutboxEvent, JobContext } from "./types";
export { defineJob, defineSubscriber } from "./types";

/**
 * JobQueue port. In both web and worker, enqueueing goes through the transactional
 * outbox (so a job is enqueued iff the surrounding transaction commits); the worker's
 * dispatcher hands rows to pg-boss. Pass `tx` to enqueue inside your transaction.
 */
export interface JobQueue {
  enqueue(name: string, data?: Record<string, unknown>, opts?: EnqueueOptions & { tx?: DbOrTx }): Promise<void>;
  emit(topic: string, payload?: Record<string, unknown>, opts?: { tx?: DbOrTx }): Promise<void>;
}

export const jobQueue: JobQueue = {
  enqueue: (name, data = {}, opts = {}) => enqueueJob(opts.tx ?? db, name, data, opts),
  emit: (topic, payload = {}, opts = {}) => publishEvent(opts.tx ?? db, topic, payload),
};
