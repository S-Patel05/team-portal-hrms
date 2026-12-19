import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";

/** Module "share" background jobs + outbox event subscribers (registered by the worker). Owner: EXPORTS. */
export const jobs: JobDefinition[] = [
  {
    name: "share.diagrams",
    /**
     * Draw the Mermaid diagrams of a share link's frozen snapshot into the render cache (SVG for the page,
     * PNG kept for DOCX). Idempotent: cached sources are skipped. Payload: the link id only.
     */
    async handler(data) {
      const [{ db }, { eq }, { shareLinks }, { ensureDiagrams }] = await Promise.all([
        import("@/platform/db/client"),
        import("drizzle-orm"),
        import("./schema"),
        import("@/modules/render/mermaid"),
      ]);
      const [link] = await db.select({ snapshot: shareLinks.snapshot }).from(shareLinks).where(eq(shareLinks.id, String(data.linkId))).limit(1);
      if (!link) return;
      const sources = link.snapshot.blocks.flatMap((b) => (b.type === "diagram" && b.source.trim() ? [b.source] : []));
      if (sources.length) await ensureDiagrams(sources);
    },
    retryLimit: 2,
    retryDelaySeconds: 30,
    expireInSeconds: 180,
    concurrency: 1,
    // Keyed per link (share-diagrams:<id>) and enqueued on views: one queued-or-running job per link.
    policy: "exclusive",
  },
];
export const subscribers: EventSubscriber[] = [];
