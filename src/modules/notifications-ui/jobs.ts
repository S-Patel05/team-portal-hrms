import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "notifications-ui" background jobs + outbox event subscribers (registered by the worker). Owner: PEOPLE. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
