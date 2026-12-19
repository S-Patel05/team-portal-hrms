import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";
import { defineJob } from "@/platform/jobs/types";
import { logger } from "@/platform/logger";
import { ORG_TIMEZONE } from "@/platform/jobs/types";

/**
 * Module "myspace" background jobs (ME-04). Payloads carry ids only, never reminder text.
 * The per-reminder job gives on-the-minute delivery; the sweep catches anything a job missed.
 */
export const jobs: JobDefinition[] = [
  defineJob<{ reminderId?: string; seq?: number }>({
    name: "myspace.reminder.fire",
    retryLimit: 5,
    retryDelaySeconds: 20,
    async handler(data) {
      const { deliverDue } = await import("./reminders");
      if (typeof data.reminderId !== "string") return;
      await deliverDue({ id: data.reminderId, seq: typeof data.seq === "number" ? data.seq : undefined });
    },
  }) as JobDefinition,
  defineJob({
    name: "myspace.reminders.sweep",
    schedule: { cron: "* * * * *", tz: "UTC" },
    async handler() {
      const { deliverDue, reanchorZones } = await import("./reminders");
      // Series whose owner changed time zone follow the new zone before anything is delivered.
      await reanchorZones();
      // Drain in batches; a backlog after downtime is delivered once per reminder, not once per missed time.
      for (let i = 0; i < 20; i++) {
        const r = await deliverDue({ limit: 100 });
        if (r.delivered + r.deferred + r.skipped < 100) break;
      }
    },
  }),
  defineJob({
    name: "myspace.purge",
    schedule: { cron: "41 3 * * *", tz: ORG_TIMEZONE },
    async handler() {
      const { purgeDeleted } = await import("./reminders");
      await purgeDeleted();
      logger.info("myspace: purged items deleted over 30 days ago");
    },
  }),
];

export const subscribers: EventSubscriber[] = [];
