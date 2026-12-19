import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "demos" background jobs (registered by the worker). Owner: EXPORTS. Payload: ids only. */
export const jobs: JobDefinition[] = [
  {
    name: "demos.generate",
    /** Generate, assemble and validate one tier's interactive demo (LLM + headless Chrome: worker only). */
    async handler(data) {
      const { generateDemo } = await import("./generate");
      await generateDemo(String(data.demoId));
    },
    retryLimit: 1,
    retryDelaySeconds: 30,
    expireInSeconds: 900,
    concurrency: 1,
  },
];
export const subscribers: EventSubscriber[] = [];
