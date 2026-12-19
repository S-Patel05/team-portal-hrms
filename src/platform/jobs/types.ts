/**
 * Job + event-subscriber definitions. Modules export `jobs` and `subscribers` from
 * `src/modules/<m>/jobs.ts`; the worker (`src/worker/index.ts`) registers all of them.
 * Payloads carry ids only (no pricing, salaries, secrets).
 */
export interface JobContext {
  jobId: string;
  name: string;
  retryCount: number;
}

export interface JobDefinition<T = Record<string, unknown>> {
  /** Queue name, namespaced by module: "attendance.missing-clockout-reminder". */
  name: string;
  handler: (data: T, ctx: JobContext) => Promise<void>;
  /**
   * Optional cron schedule (5-field) evaluated in `tz` (default UTC). `tz: ORG_TIMEZONE` ("org")
   * means the company's primary time zone (company settings), resolved when the worker starts.
   */
  schedule?: { cron: string; tz?: string; data?: Record<string, unknown> };
  retryLimit?: number;
  retryDelaySeconds?: number;
  expireInSeconds?: number;
  /** Max jobs processed concurrently by this worker. */
  concurrency?: number;
  /**
   * pg-boss queue policy. `singletonKey` only dedupes on a non-standard policy:
   *  - "short": at most one QUEUED job per key (duplicates are dropped at send);
   *  - "exclusive": at most one queued OR active job per key.
   * Use them only when EVERY send to the queue carries a `singletonKey` (keyless sends
   * share one key and would collapse into a single job). Default "standard".
   */
  policy?: "standard" | "short" | "exclusive";
}

export interface OutboxEvent<T = Record<string, unknown>> {
  id: string;
  topic: string;
  payload: T;
  createdAt: string;
}

export interface EventSubscriber<T = Record<string, unknown>> {
  /** Unique subscriber name: "presence.on-leave-approved". */
  name: string;
  /** Topic to subscribe to, e.g. "leave.approved". */
  topic: string;
  handler: (event: OutboxEvent<T>, ctx: JobContext) => Promise<void>;
}

export function defineJob<T = Record<string, unknown>>(def: JobDefinition<T>): JobDefinition<T> {
  return def;
}
export function defineSubscriber<T = Record<string, unknown>>(def: EventSubscriber<T>): EventSubscriber<T> {
  return def;
}

/** Schedule zone sentinel: the company's primary time zone (company settings), read at worker start. */
export const ORG_TIMEZONE = "org";
