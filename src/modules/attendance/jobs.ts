import { defineJob, type EventSubscriber, type JobDefinition } from "@/platform/jobs/types";
import { logger } from "@/platform/logger";

/** Module "attendance" background jobs + outbox event subscribers (registered by the worker). Owner: ATTENDANCE. */
export const jobs: JobDefinition[] = [
  defineJob({
    name: "attendance.open-session-sweep",
    // ATT-04: remind after the shift ends (+30m), flag + close as incomplete after +4h.
    schedule: { cron: "*/10 * * * *", tz: "UTC" },
    retryLimit: 1,
    async handler() {
      const { sweepOpenSessions } = await import("./service");
      const r = await sweepOpenSessions();
      if (r.reminded || r.flagged) logger.info(r, "attendance open-session sweep");
    },
  }),
];
export const subscribers: EventSubscriber[] = [];
