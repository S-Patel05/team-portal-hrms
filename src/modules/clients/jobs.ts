import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "clients" background jobs + outbox event subscribers (registered by the worker). Owner: ENGINE. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
