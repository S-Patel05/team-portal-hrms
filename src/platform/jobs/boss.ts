import "server-only";
import { PgBoss } from "pg-boss";
import { env } from "../env";
import { logger } from "../logger";
import type { EventSubscriber, JobDefinition } from "./types";
import type { OutboxSink } from "../outbox";
import { ORG_TIMEZONE } from "./types";
import { DEFAULT_REGION } from "@/platform/region";

export const PGBOSS_SCHEMA = "pgboss";

export function createBoss(): PgBoss {
  const boss = new PgBoss({ connectionString: env().DATABASE_URL, schema: PGBOSS_SCHEMA, application_name: "portal-worker" });
  boss.on("error", (err) => logger.error({ err }, "pg-boss error"));
  return boss;
}

export const subscriberQueue = (sub: { name: string }) => `evt.${sub.name}`;

export interface QueueSpec {
  policy: "standard" | "short" | "exclusive";
  retryLimit: number;
  retryDelay: number;
  retryBackoff: boolean;
  expireInSeconds?: number;
}

/** Jobs not yet finished (queued, retrying or running) in a queue. */
async function pendingJobCount(boss: PgBoss, name: string): Promise<number> {
  const res = await boss.getDb().executeSql(
    `SELECT count(*)::int AS n FROM ${PGBOSS_SCHEMA}.job WHERE name = $1 AND state IN ('created', 'retry', 'active')`,
    [name],
  );
  return Number((res.rows[0] as { n?: number } | undefined)?.n ?? 0);
}

/**
 * Create the queue, or bring an existing one in line with the code: `createQueue` is a
 * no-op for an existing queue, so retry/expiry options are applied with `updateQueue`. The
 * policy cannot be updated in place: a queue whose policy differs is recreated once it has
 * no pending jobs (otherwise a warning, and the next start tries again).
 */
export async function ensureQueue(boss: PgBoss, name: string, spec: QueueSpec): Promise<void> {
  const { policy, ...options } = spec;
  const existing = await boss.getQueue(name);
  if (!existing) {
    await boss.createQueue(name, { policy, ...options });
    return;
  }
  if ((existing.policy ?? "standard") !== policy) {
    const pending = await pendingJobCount(boss, name);
    if (pending === 0) {
      await boss.deleteQueue(name);
      await boss.createQueue(name, { policy, ...options });
      logger.info({ queue: name, from: existing.policy, to: policy }, "queue recreated with its configured policy");
      return;
    }
    logger.warn({ queue: name, policy: existing.policy, wanted: policy, pending }, "queue policy differs from the code; it is recreated once drained");
  }
  await boss.updateQueue(name, options);
}

/** Register job handlers + schedules and event-subscriber queues on a started boss. */
export async function registerAll(boss: PgBoss, jobs: JobDefinition[], subscribers: EventSubscriber[], opts: { orgTimezone?: string } = {}) {
  const seen = new Set<string>();
  for (const def of jobs) {
    if (seen.has(def.name)) throw new Error(`Duplicate job name ${def.name}`);
    seen.add(def.name);
    await ensureQueue(boss, def.name, {
      policy: def.policy ?? "standard",
      retryLimit: def.retryLimit ?? 3,
      retryDelay: def.retryDelaySeconds ?? 30,
      retryBackoff: true,
      expireInSeconds: def.expireInSeconds ?? 15 * 60,
    });
    await boss.work<Record<string, unknown>>(def.name, { batchSize: 1, localConcurrency: def.concurrency ?? 1 }, async ([job]) => {
      const started = Date.now();
      try {
        await (def.handler as JobDefinition["handler"])(job.data ?? {}, { jobId: job.id, name: def.name, retryCount: job.retryCount ?? 0 });
        logger.info({ job: def.name, id: job.id, ms: Date.now() - started }, "job done");
      } catch (err) {
        logger.error({ err, job: def.name, id: job.id }, "job failed");
        throw err;
      }
    });
    if (def.schedule) {
      const tz = def.schedule.tz === ORG_TIMEZONE ? (opts.orgTimezone ?? DEFAULT_REGION.defaultTimezone) : (def.schedule.tz ?? "UTC");
      await boss.schedule(def.name, def.schedule.cron, def.schedule.data ?? {}, { tz });
    }
  }
  for (const sub of subscribers) {
    const queue = subscriberQueue(sub);
    if (seen.has(queue)) throw new Error(`Duplicate subscriber ${sub.name}`);
    seen.add(queue);
    // Every event send carries `${event.id}:${sub.name}`: one queued-or-running job per event.
    await ensureQueue(boss, queue, { policy: "exclusive", retryLimit: 5, retryDelay: 30, retryBackoff: true });
    await boss.work<{ id: string; topic: string; payload: Record<string, unknown>; createdAt: string }>(queue, { batchSize: 1 }, async ([job]) => {
      await sub.handler(job.data, { jobId: job.id, name: queue, retryCount: 0 });
    });
  }
}

export function bossSink(boss: PgBoss, subscribers: EventSubscriber[], knownJobs: Set<string>): OutboxSink {
  const byTopic = new Map<string, EventSubscriber[]>();
  for (const s of subscribers) byTopic.set(s.topic, [...(byTopic.get(s.topic) ?? []), s]);
  return {
    async sendJob(name, data, opts) {
      if (!knownJobs.has(name)) throw new Error(`No job registered named "${name}"`);
      await boss.send(name, data, { singletonKey: opts.singletonKey });
    },
    async sendEvent(topic, event) {
      for (const sub of byTopic.get(topic) ?? []) {
        await boss.send(subscriberQueue(sub), event, { singletonKey: `${event.id}:${sub.name}` });
      }
    },
  };
}
