import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "exports" background jobs (registered by the worker). Owner: EXPORTS. Payload: ids only. */
export const jobs: JobDefinition[] = [
  {
    name: "exports.render",
    /** Render one queued PDF/DOCX artifact from its audience view and pinned kit, then store it. */
    async handler(data) {
      const { renderArtifact } = await import("./render");
      await renderArtifact(String(data.artifactId));
    },
    retryLimit: 2,
    retryDelaySeconds: 20,
    expireInSeconds: 300,
    concurrency: 2,
  },
];
export const subscribers: EventSubscriber[] = [];
