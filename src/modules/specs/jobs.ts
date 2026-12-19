import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "specs" background jobs + outbox event subscribers (registered by the worker). Owner: SPECS. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
