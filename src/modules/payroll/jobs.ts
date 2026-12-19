import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "payroll" background jobs + outbox event subscribers (registered by the worker). Owner: PAYROLL. */
export const jobs: JobDefinition[] = [
  {
    name: "payroll.render-slip",
    /** Render a published slip's PDF once from its frozen snapshot, then notify the employee. */
    async handler(data) {
      const { renderSlip } = await import("./slips");
      await renderSlip(String(data.slipId));
    },
    retryLimit: 5,
    retryDelaySeconds: 30,
    expireInSeconds: 300,
    concurrency: 2,
    // Every send is keyed (slip:<id>, slip-retry:<id>:<n>): drop duplicate queued renders.
    policy: "short",
  },
];
export const subscribers: EventSubscriber[] = [];
