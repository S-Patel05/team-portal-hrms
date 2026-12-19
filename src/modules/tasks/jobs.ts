import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "tasks" background jobs + outbox event subscribers (registered by the worker). Owner: WORK. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
