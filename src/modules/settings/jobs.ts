import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "settings" background jobs + outbox event subscribers (registered by the worker). Owner: FOUNDATION (base) / PEOPLE. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
