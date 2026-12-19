import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "approvals-ui" background jobs + outbox event subscribers (registered by the worker). Owner: PEOPLE. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
