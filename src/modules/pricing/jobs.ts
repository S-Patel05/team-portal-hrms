import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "pricing" background jobs + outbox event subscribers (registered by the worker). Owner: PROPOSALS. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
