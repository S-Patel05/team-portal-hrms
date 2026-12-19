import { and, eq, sql } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";

/**
 * Module "share" idempotent seed. Owner: EXPORTS. Runs after the brand kit.
 *
 * Drives the real services as the Operations Manager (EMP-003) on the seeded TableTop v2
 * spec's current baseline: renders the client PDF and Word copies (stored artifacts,
 * DOC-06), creates a client share link with email-code verification and the PDF offered,
 * and a second, older link on the superseded Baseline 1 that the client acknowledged and
 * that was later revoked. Rendering needs Chrome; if it is missing the artifacts stay
 * queued for the worker. Share URLs are printed once (dev only): tokens are never stored.
 */
export const seed: SeedModule = {
  name: "share",
  async run(ctx) {
    const { shareLinks, shareAcknowledgements } = await import("./schema");
    const { specDocuments } = await import("@/modules/specs/schema");
    const [doc] = await ctx.db.select({ id: specDocuments.id, projectId: specDocuments.projectId }).from(specDocuments).where(eq(specDocuments.docCode, "TABL")).limit(1);
    if (!doc) {
      ctx.log("  share: TABL spec not seeded; skipped");
      return;
    }
    const [{ n }] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(shareLinks).where(eq(shareLinks.documentId, doc.id));
    if (n > 0) {
      ctx.log("  share: already seeded");
      return;
    }
    const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
    const specs = await import("@/modules/specs/service");
    const exportsSvc = await import("@/modules/exports/service");
    const { renderArtifact } = await import("@/modules/exports/render");
    const shareSvc = await import("./service");
    const managerId = ctx.employeeIdByCode.get("EMP-003");
    if (!managerId) throw new Error("share seed: EMP-003 missing");
    const manager = await loadActorForEmployee(managerId, { userId: null, sessionId: null });
    if (!manager) throw new Error("share seed: cannot load manager");

    const versions = await specs.listVersions(manager, doc.id);
    const current = versions.find((v) => v.state === "baselined");
    const older = versions.find((v) => v.state === "superseded");
    if (!current) {
      ctx.log("  share: no baseline; skipped");
      return;
    }

    // Stored artifacts for the current baseline (client copy, PDF + Word; internal PDF).
    const requests = [
      { format: "pdf" as const, audience: "client" as const },
      { format: "docx" as const, audience: "client" as const },
      { format: "pdf" as const, audience: "internal" as const },
    ];
    let rendered = 0;
    for (const r of requests) {
      const { artifactId } = await exportsSvc.requestExport(manager, { documentId: doc.id, versionRef: current.id, ...r });
      try {
        await renderArtifact(artifactId);
        rendered++;
      } catch (err) {
        ctx.log(`  share: render skipped (${(err as Error).message}); the worker will render it`);
      }
    }

    // An older link on Baseline 1: acknowledged by the client, later revoked.
    if (older) {
      const oldLink = await shareSvc.createShareLink(manager, {
        documentId: doc.id,
        versionId: older.id,
        audience: "client",
        expiresInDays: 30,
        label: "Baseline 1 review",
        recipientName: "Imran Qureshi",
        recipientEmail: "imran@saffronhouse.example",
        requireEmailCode: false,
        includePdf: false,
        acknowledgePriceWarnings: true,
      });
      const [row] = await ctx.db.select().from(shareLinks).where(eq(shareLinks.id, oldLink.id));
      await ctx.db.insert(shareAcknowledgements).values({
        linkId: row.id,
        documentId: row.documentId,
        versionId: row.versionId,
        versionLabel: row.versionLabel,
        contentHash: row.contentHash,
        signerName: "Imran Qureshi",
        signerTitle: "Owner",
        signerEmail: "imran@saffronhouse.example",
        statement: (await import("./snapshot")).acknowledgementStatement(row.snapshot.meta, row.snapshot.kit.companyName),
        statementVersion: (await import("./snapshot")).ACK_STATEMENT_VERSION,
        emailVerified: true,
        ipAddress: "203.0.113.24",
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 Safari/17.6",
        acknowledgedAt: new Date(ctx.now.getTime() - 9 * 86_400_000),
      });
      await ctx.db.update(shareLinks).set({ viewCount: 4, lastViewedAt: new Date(ctx.now.getTime() - 9 * 86_400_000) }).where(eq(shareLinks.id, row.id));
      await shareSvc.revokeShareLink(manager, row.id, "Superseded by Baseline 2 (CR-001).");
    }

    const link = await shareSvc.createShareLink(manager, {
      documentId: doc.id,
      versionId: current.id,
      audience: "client",
      expiresInDays: 30,
      label: "Baseline 2 sign-off",
      recipientName: "Imran Qureshi",
      recipientEmail: "imran@saffronhouse.example",
      requireEmailCode: true,
      includePdf: true,
      acknowledgePriceWarnings: true,
    });
    await ctx.db.update(shareLinks).set({ viewCount: 2, lastViewedAt: new Date(ctx.now.getTime() - 3_600_000) }).where(and(eq(shareLinks.id, link.id)));
    // The shared Chrome instance would keep the seed process alive.
    await (await import("@/modules/render/service")).closeRenderer();
    ctx.log(`  share: ${rendered} artifacts rendered, ${older ? 2 : 1} links; dev link (shown once): ${link.url}`);
  },
};
