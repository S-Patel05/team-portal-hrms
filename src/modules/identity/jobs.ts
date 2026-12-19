import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "identity" background jobs + outbox event subscribers (registered by the worker). Owner: FOUNDATION. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
