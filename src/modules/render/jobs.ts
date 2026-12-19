import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "render" background jobs + outbox event subscribers (registered by the worker). Owner: PAYROLL. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
