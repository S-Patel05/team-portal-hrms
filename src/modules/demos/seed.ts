import { and, eq, sql } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";

/**
 * Module "demos" idempotent seed. Owner: EXPORTS.
 *
 * As the Operations Manager, generates one demo per version of the seeded TableTop v2 Proposal
 * (linked to its versions, named exactly as they are, so the proposal page and the exports page
 * agree) and one demo of the seeded single-version Brief through the real pipeline (engine "demo" task with the fake provider in
 * dev → schema/ref checks → assembly → sandboxed headless validation). A spec share link can
 * embed only a demo of the spec itself, so one more demo of the spec's middle suggested tier is
 * generated for the client walkthrough link. Needs Chrome; without it the demos stay queued
 * for the worker.
 */
export const seed: SeedModule = {
  name: "demos",
  async run(ctx) {
    const { demos } = await import("./schema");
    const { specDocuments } = await import("@/modules/specs/schema");
    const [doc] = await ctx.db.select({ id: specDocuments.id }).from(specDocuments).where(eq(specDocuments.docCode, "TABL")).limit(1);
    if (!doc) return;
    const [{ n }] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(demos).where(and(eq(demos.documentId, doc.id), eq(demos.status, "ready")));
    if (n > 0) {
      ctx.log("  demos: already seeded");
      return;
    }
    const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
    const svc = await import("./service");
    const { generateDemo } = await import("./generate");
    const managerId = ctx.employeeIdByCode.get("EMP-003");
    const manager = managerId ? await loadActorForEmployee(managerId, { userId: null, sessionId: null }) : null;
    if (!manager) throw new Error("demos seed: cannot load manager");
    const [{ projectId }] = await ctx.db.select({ projectId: specDocuments.projectId }).from(specDocuments).where(eq(specDocuments.id, doc.id));
    const plans = await svc.demoPlan(manager, projectId);
    const plan = plans.find((p) => p.documentId === doc.id);
    if (!plan || plan.suggestedTiers.length === 0) {
      ctx.log("  demos: no modules to demo; skipped");
      return;
    }
    // One demo per version of the seeded 3-version Proposal (DEMO-01 via PROP-01: its switcher shows the version
    // names), and one for the seeded single-version Brief. Picked by title and type, never "the first on the spec".
    const { proposals } = await import("@/modules/proposals/schema");
    const { SAMPLE_BRIEF_TITLE, SAMPLE_PROPOSAL_TITLE } = await import("@/modules/proposals/seed");
    const sample = async (title: string, docKind: "brief" | "proposal") =>
      (
        await ctx.db
          .select({ id: proposals.id })
          .from(proposals)
          .where(and(eq(proposals.specDocumentId, doc.id), eq(proposals.title, title), eq(proposals.docKind, docKind)))
          .limit(1)
      )[0] ?? null;
    const proposal = await sample(SAMPLE_PROPOSAL_TITLE, "proposal");
    const brief = await sample(SAMPLE_BRIEF_TITLE, "brief");
    const optionIds = [
      ...(proposal ? (await svc.requestDemosForProposal(manager, { proposalId: proposal.id })).ids : []),
      ...(brief ? (await svc.requestDemosForProposal(manager, { proposalId: brief.id })).ids : []),
    ];
    // The client walkthrough link embeds a demo of the spec version it shares (the middle suggested tier).
    const walkthrough = plan.suggestedTiers[Math.min(1, plan.suggestedTiers.length - 1)];
    const { ids: specIds } = await svc.requestDemos(manager, { documentId: doc.id, versionId: plan.versionId, tiers: plan.suggestedTiers, generate: [walkthrough.key] });
    const ids = [...optionIds, ...specIds];
    let ready = 0;
    for (const id of ids) {
      try {
        await generateDemo(id);
        const [row] = await ctx.db.select({ status: demos.status }).from(demos).where(eq(demos.id, id));
        if (row?.status === "ready") ready++;
      } catch (err) {
        ctx.log(`  demos: generation skipped (${(err as Error).message}); the worker will run it`);
      }
    }
    let note = "";
    const middle = specIds[0];
    const [mid] = await ctx.db.select({ status: demos.status, tierName: demos.tierName }).from(demos).where(eq(demos.id, middle));
    if (mid?.status === "ready") {
      const share = await import("@/modules/share/service");
      const link = await share.createShareLink(manager, {
        documentId: doc.id,
        versionId: plan.versionId,
        audience: "client",
        expiresInDays: 14,
        label: `Demo walkthrough: ${mid.tierName}`,
        recipientName: "Imran Qureshi",
        requireEmailCode: false,
        includePdf: true,
        demoId: middle,
        acknowledgePriceWarnings: true,
      });
      note = `; demo link (shown once): ${link.url}`;
    }
    ctx.log(`  demos: ${ready}/${ids.length} demos generated and validated (${optionIds.length} client document versions, ${specIds.length} spec walkthrough)${note}`);
  },
};
