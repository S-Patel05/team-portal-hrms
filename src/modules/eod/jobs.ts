import { defineJob, defineSubscriber, type EventSubscriber, type JobDefinition } from "@/platform/jobs/types";
import { logger } from "@/platform/logger";

/**
 * Module "eod" background jobs + outbox subscribers (registered by the worker). Owner: WORK.
 * Handlers import the service lazily so the worker loads this file without a DB round trip.
 */
export const jobs: JobDefinition[] = [
  defineJob({
    name: "eod.send-reminders",
    // Every 15 minutes in UTC; each employee's shift end is evaluated in their own zone.
    schedule: { cron: "*/15 * * * *", tz: "UTC" },
    retryLimit: 1,
    expireInSeconds: 600,
    async handler() {
      const { sendDueReminders } = await import("./service");
      const sent = await sendDueReminders(new Date());
      if (sent) logger.info({ sent }, "eod reminders sent");
    },
  }) as JobDefinition,
];

export const subscribers: EventSubscriber[] = [
  defineSubscriber<{ itemId: string; from: string; to: string }>({
    name: "eod.resolve-blockers-on-task-change",
    topic: "tasks.item.status_changed",
    async handler(event) {
      const { autoResolveBlockersForItem } = await import("./service");
      const n = await autoResolveBlockersForItem(event.payload.itemId, event.payload.to);
      if (n) logger.info({ itemId: event.payload.itemId, resolved: n }, "eod blockers auto-resolved");
    },
  }) as EventSubscriber,
];
