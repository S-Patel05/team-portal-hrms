import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "holidays" background jobs + outbox event subscribers (registered by the worker). Owner: LEAVE. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
