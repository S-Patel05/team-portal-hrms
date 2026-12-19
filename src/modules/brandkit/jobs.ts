import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "brandkit" background jobs + outbox event subscribers (registered by the worker). Owner: EXPORTS. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
