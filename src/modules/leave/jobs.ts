import { ORG_TIMEZONE, defineJob, type EventSubscriber, type JobDefinition } from "@/platform/jobs/types";
import { logger } from "@/platform/logger";
import { orgToday } from "@/modules/settings/region";

/**
 * Module "leave" background jobs (registered by the worker). Owner: LEAVE.
 * - leave.accrue: daily, idempotent accrual + year-end carry-over + carry expiry (dates in the company's primary zone).
 * - leave.escalate-approvals: daily reminder/escalation of stale leave approvals.
 */
export const LEAVE_ACCRUE_JOB = "leave.accrue";
export const LEAVE_ESCALATE_JOB = "leave.escalate-approvals";

export const jobs: JobDefinition[] = [
  defineJob<{ asOf?: string; employeeIds?: string[] }>({
    name: LEAVE_ACCRUE_JOB,
    schedule: { cron: "15 1 * * *", tz: ORG_TIMEZONE },
    retryLimit: 3,
    retryDelaySeconds: 300,
    concurrency: 1,
    async handler(data) {
      const { runLeaveAccruals } = await import("./accrual-runner");
      const asOf = data.asOf ?? (await orgToday());
      const result = await runLeaveAccruals(asOf, { employeeIds: data.employeeIds });
      logger.info({ ...result }, "leave accrual run complete");
    },
  }) as JobDefinition,
  defineJob({
    name: LEAVE_ESCALATE_JOB,
    schedule: { cron: "0 10 * * 1-5", tz: ORG_TIMEZONE },
    retryLimit: 2,
    concurrency: 1,
    async handler() {
      const { escalateStaleLeaveApprovals } = await import("./escalation");
      const result = await escalateStaleLeaveApprovals();
      logger.info({ ...result }, "leave approval escalation complete");
    },
  }),
];

export const subscribers: EventSubscriber[] = [];
