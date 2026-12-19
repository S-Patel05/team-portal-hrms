import { and, eq, sql } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import type { Actor } from "@/platform/authz/actor";

/**
 * Module "proposals" idempotent seed. Owner: PROPOSALS.
 *
 * Drives the real service workflow for the sample engagement (SH-TABL, Saffron House), one client
 * document of each type (user decision 2026-11-24: Brief vs Proposal):
 *  - the PROPOSAL (Proposal · 3 versions · Priced): the Manager builds three versions on the TableTop v2
 *    spec's current baseline and names them himself ("POS and stock", "POS, stock and books", "Full
 *    Restaurant System"; the internal keys basic / pro / max never print), the engineering lead estimates
 *    every requirement in person-days, the engine's first draft is refined by hand, and two devs are
 *    asked to review the pricing-free copy (one done, one pending). Prices are added by the `pricing`
 *    seed, which runs next;
 *  - the BRIEF (Brief · Single version · No pricing): the requirements brief of the same baseline for
 *    the owner's sign-off, with its purpose and background written, still a draft.
 */
export const SAMPLE_PROPOSAL_TITLE = "TableTop v2 Restaurant System: delivery options";
export const SAMPLE_BRIEF_TITLE = "TableTop v2 Restaurant System: requirements brief";

/** Deterministic, realistic person-day estimate for a requirement (tenths of a day). */
function estimateFor(item: { blockId: string; kind: string; priority: string; classification: string | null }): number {
  let h = 0;
  for (const c of item.blockId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const jitter = h % 5; // 0..4 half-days
  const base =
    item.kind === "user_story" ? 30 : item.kind === "nfr" ? 25 : item.classification === "connect" ? 50 : item.classification === "automate" ? 70 : item.classification === "keep" ? 10 : 45;
  const weight = item.priority === "must" ? 1.2 : item.priority === "should" ? 1 : 0.8;
  return Math.round((base * weight) / 5) * 5 + jitter * 5;
}

export const seed: SeedModule = {
  name: "proposals",
  async run(ctx) {
    const svc = await import("./service");
    const model = await import("./model");
    const { proposals, proposalTiers } = await import("./schema");
    const { specDocuments } = await import("@/modules/specs/schema");
    const { projects } = await import("@/modules/clients/schema");
    const { loadActorForEmployee } = await import("@/platform/authz/load-actor");

    const actor = async (code: string): Promise<Actor> => {
      const id = ctx.employeeIdByCode.get(code);
      if (!id) throw new Error(`proposals seed: employee ${code} missing`);
      const a = await loadActorForEmployee(id, { userId: null, sessionId: null });
      if (!a) throw new Error(`proposals seed: cannot load actor ${code}`);
      return a;
    };

    const [project] = await ctx.db.select().from(projects).where(eq(projects.code, "SH-TABL")).limit(1);
    if (!project) {
      ctx.log("proposals: SH-TABL project not found, skipped");
      return;
    }
    const [existing] = await ctx.db.select({ id: proposals.id }).from(proposals).where(and(eq(proposals.projectId, project.id), eq(proposals.title, SAMPLE_PROPOSAL_TITLE))).limit(1);
    const [existingBrief] = await ctx.db.select({ id: proposals.id }).from(proposals).where(and(eq(proposals.projectId, project.id), eq(proposals.title, SAMPLE_BRIEF_TITLE))).limit(1);
    if (existing && existingBrief) {
      ctx.log("proposals: sample proposal and brief already present");
      return;
    }
    const [doc] = await ctx.db
      .select()
      .from(specDocuments)
      .where(and(eq(specDocuments.projectId, project.id), sql`${specDocuments.currentBaselineId} is not null`))
      .limit(1);
    if (!doc) {
      ctx.log("proposals: no baselined spec on SH-TABL, skipped");
      return;
    }

    // reviewers are addressed by work name: EMP-008 works as "Sam T"
    const [tobias, leah, samT] = await Promise.all([actor("EMP-003"), actor("EMP-004"), actor("EMP-008")]);

    if (!existingBrief) await seedBrief(ctx, svc, tobias, project.id, doc.id, estimateFor);
    if (existing) {
      ctx.log("proposals: sample proposal already present");
      return;
    }

    // ------------------------------------------------------------ versions over Baseline 2
    const { id } = await svc.createProposal(tobias, {
      projectId: project.id,
      specDocumentId: doc.id,
      title: SAMPLE_PROPOSAL_TITLE,
      docKind: "proposal",
      versionsMode: "multiple",
      versionCount: 3,
      includePricing: true,
      namingPreset: "custom",
    });
    let dto = await svc.getProposal(tobias, id);
    const byKey = new Map(dto.tiers.map((t) => [t.key, t]));
    const tierText: Record<string, { name: string; tagline: string; summary: string; deliverables: string[] }> = {
      basic: {
        name: "POS and stock",
        tagline: "Point of sale, kitchen and stock for the Riverside branch",
        summary:
          "Replaces the standalone POS and the stock spreadsheet with one system that keeps serving offline. Finance postings and natural-language questions wait for a later phase; the accountant keeps the current monthly process.",
        deliverables: [
          "POS with kitchen display, split bills and till sessions",
          "Inventory with recipes, deliveries and stock counts",
          "Role-based access for one branch",
          "Acceptance run against every must-have criterion",
          "Training for cashiers, chefs and the store keeper",
          "Two weeks of post-launch support",
        ],
      },
      pro: {
        name: "POS, stock and books",
        tagline: "Books that close without re-keying",
        summary:
          "Everything in POS and stock, plus double-entry finance, vendors and purchasing, so every order, delivery and stock count posts to the books as it happens and the accountant stops rebuilding them from receipts.",
        deliverables: [
          "Finance: posting rules, general ledger, period close",
          "Vendors, purchase orders and three-way match",
          "Opening balances migrated from the current spreadsheets",
          "Accountant handbook and a supervised first month-end close",
          "Four weeks of post-launch support",
        ],
      },
      max: {
        name: "Full Restaurant System",
        tagline: "The full TableTop v2 specification, ready for a second branch",
        summary:
          "The complete baselined specification: everything in POS, stock and books, plus reporting with plain-English questions and the access model for more branches, with extended hypercare through the first busy season.",
        deliverables: [
          "Dashboards, reports and natural-language questions",
          "Multi-branch access control and branch setup guide",
          "Monitoring and alerting on the on-site server",
          "Handover pack: architecture notes, runbooks, admin guide",
          "Eight weeks of hypercare",
        ],
      },
    };
    for (const t of dto.tiers) {
      const txt = tierText[t.key];
      if (!txt) continue;
      await svc.updateTier(tobias, t.id, { name: txt.name, tagline: txt.tagline, summary: txt.summary, phases: t.phases, deliverables: txt.deliverables, overheadTenths: 0, overheadNote: "" });
    }

    // Reporting is only in the full option: keep its items out of the first two.
    const reporting = dto.groups.find((g) => /reporting/i.test(g.title));
    if (reporting) {
      for (const key of ["basic", "pro"]) {
        const t = byKey.get(key);
        if (t) await svc.setTierScope(tobias, t.id, { blockIds: reporting.items.map((i) => i.blockId), include: false });
      }
    }
    // Finance starts in the second option: the first keeps the accountant's current process.
    const finance = dto.groups.find((g) => /finance/i.test(g.title));
    const basic = byKey.get("basic");
    if (finance && basic) await svc.setTierScope(tobias, basic.id, { blockIds: finance.items.map((i) => i.blockId), include: false });

    // ------------------------------------------------------------ effort by the engineering lead (via the manager's DAL)
    const items = model.scopeItems(dto.groups);
    await svc.setEstimates(
      tobias,
      id,
      items.map((i) => ({ blockId: i.blockId, effortTenths: estimateFor(i), note: i.kind === "nfr" ? "Includes the verification run named in the requirement" : "" })),
    );
    await svc.applySuggestedOverhead(tobias, id);

    // ------------------------------------------------------------ narrative: engine draft, then the Manager's edit
    const view = await svc.draftInputFor(id);
    const { fakeDraft, solutionsByTierKey } = await import("./ai-context");
    const draft = fakeDraft(view);
    await ctx.db.transaction(async (tx) => {
      await svc.saveDraftFromRun(tx, {
        proposalId: id,
        runId: null,
        requestedBy: tobias.employeeId,
        model: "claude-opus-5-5",
        draft: { ...draft, solutions: solutionsByTierKey(view, draft.solutions) },
      });
    });
    dto = await svc.getProposal(tobias, id);
    const sections: import("./model").Narrative = {
      summary:
        "Saffron House runs on a standalone POS, a stock spreadsheet and an accountant who rebuilds the books from receipts every month. You asked us for one system where every order, delivery and stock count lands in the books as it happens, that keeps serving when the internet drops, and that can grow into a second branch.\n\nThis proposal sets out three ways to get there, all built on the agreed TableTop v2 specification. Each keeps your card terminals and Foodpanda, connects what should talk to each other, and builds only what nothing off the shelf does well.",
      understanding:
        "Today the till rarely closes cleanly, food cost stays a guess until the month-end count, and sales are typed twice: once at the counter and again by the accountant. Evening Foodpanda orders are retyped by staff, which causes errors at the pass. You want cashiers to explain any variance at close, managers to see food cost every week, and the accountant to accept a trial balance without re-keying. You also want to ask the system plain questions, the way you ask your accountant.",
      solutions: {
        basic:
          "POS and stock replaces the standalone POS and the stock spreadsheet. Waiters take orders by table on tablets, the kitchen works from screens instead of paper tickets, split bills and till sessions are built in, and the system keeps taking orders offline and syncs when the connection returns. Deliveries, recipes and stock counts give you food cost without a manual reconciliation.\n\nFinance and the plain-English questions are not part of this option; your accountant keeps the current monthly process until you add them.",
        pro: "POS, stock and books adds the books. Every sale, delivery and stock count posts to a double-entry ledger as it happens, purchase orders are matched against deliveries and vendor invoices, and the month closes from the system instead of from receipts. We migrate your opening balances and sit with your accountant through the first close.\n\nThis is the option we recommend: it removes the double entry that costs the most time each month.",
        max: "Full Restaurant System delivers the whole specification. On top of POS, stock and books it adds dashboards, reports and plain-English questions answered from your own data, plus the access model and setup guide for a second branch. Hypercare runs for eight weeks so the first busy season is covered.",
      },
      timeline:
        "Every option follows the same stages: we confirm scope with you, build in two-week increments you can see, test against the acceptance criteria in the specification, introduce the system to each role, and support it after launch. POS and stock takes about 13 weeks, POS, stock and books about 18, and Full Restaurant System about 26, with the Foodpanda import (CR-001) included in each.",
      assumptions: [
        "Foodpanda partner API access for the Riverside branch is confirmed before the Build stage starts; without it, Foodpanda orders stay on their tablet.",
        "The on-site server and network are in place and reachable by our team before the first build increment.",
        "One owner-side decision-maker can answer scope questions within two business days.",
        "Opening balances and the current menu with recipes are provided in the agreed spreadsheet format.",
        "Acceptance is judged against the criteria in Baseline 2 of the specification.",
      ],
      terms: model.DEFAULT_TERMS,
    };
    await svc.saveNarrative(tobias, id, { sections, baseVersionNo: dto.narrative?.versionNo ?? null, note: "Tightened the summary and recommendation" });
    const pro = byKey.get("pro");
    await svc.updateProposalMeta(tobias, id, { title: SAMPLE_PROPOSAL_TITLE, validUntil: dto.validUntil, recommendedTierId: pro?.id ?? null });

    // ------------------------------------------------------------ dev review of the pricing-free copy
    const { ids } = await svc.assignReviewers(tobias, id, {
      reviewerIds: [leah.employeeId, samT.employeeId],
      dueAt: new Date(Date.now() + 2 * 86_400_000),
      instructions: "Check that each tier's scope is deliverable in its timeline with the effort shown. Prices are handled separately.",
    });
    const tiers = (await svc.getProposal(leah, id)).tiers;
    const leahReview = ids[0];
    await svc.submitReview(leah, leahReview, {
      verdict: "approved",
      summary: "Feasible as scoped. Full Restaurant System is tight on the reporting module; keep the 3-week test stage.",
      tierFeedback: tiers.map((t) => ({
        tierId: t.id,
        effortOk: true,
        timelineOk: t.key !== "max" ? true : null,
        note: t.key === "max" ? "NLQ caching needs a spike in week one of Build." : "",
      })),
    });
    // Sam T's review stays open (his approval inbox shows it)
    const [stillOpen] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(proposalTiers).where(eq(proposalTiers.proposalId, id));
    ctx.log(`proposals: seeded ${SAMPLE_PROPOSAL_TITLE} (${stillOpen?.n ?? 0} options, estimates, 2 narrative versions, 1 review done, 1 pending)`);
  },
};

/** The sample Brief: Brief · Single version · No pricing, on the same baseline, purpose and background written. */
async function seedBrief(
  ctx: Parameters<SeedModule["run"]>[0],
  svc: typeof import("./service"),
  tobias: Actor,
  projectId: string,
  specDocumentId: string,
  estimate: (item: { blockId: string; kind: string; priority: string; classification: string | null }) => number,
) {
  const model = await import("./model");
  // "custom" keeps the engine's deterministic name from the scope (no AI call while seeding).
  const { id, reference } = await svc.createProposal(tobias, { projectId, specDocumentId, title: SAMPLE_BRIEF_TITLE, docKind: "brief", versionsMode: "single", includePricing: false, namingPreset: "custom" });
  let dto = await svc.getProposal(tobias, id);
  const [only] = dto.tiers;
  if (only) {
    await svc.updateTier(tobias, only.id, {
      name: "Full Restaurant System",
      tagline: "The whole TableTop v2 specification, for the Riverside branch",
      summary: only.summary,
      phases: only.phases,
      deliverables: only.deliverables,
      overheadTenths: 0,
      overheadNote: "",
    });
  }
  await svc.setEstimates(tobias, id, model.scopeItems(dto.groups).map((i) => ({ blockId: i.blockId, effortTenths: estimate(i) })));
  await svc.applySuggestedOverhead(tobias, id);
  dto = await svc.getProposal(tobias, id);
  await svc.saveNarrative(tobias, id, {
    baseVersionNo: null,
    note: "Purpose and background for the owner's review",
    sections: {
      summary:
        "This brief sets out what we will build for Saffron House in the TableTop v2 Restaurant System, how each requirement is accepted, and how changes are handled after sign-off. It is written from Baseline 2 of the agreed specification and covers one scope: the full specification for the Riverside branch.\n\nPlease review it with the people who will use the system, the cashiers, the kitchen, the store keeper and your accountant, and sign it off when it matches what you need.",
      understanding:
        "Today the restaurant runs on a standalone POS, a stock spreadsheet and an accountant who rebuilds the books from receipts every month. Sales are typed twice, food cost is a guess until the month-end count, and evening Foodpanda orders are retyped at the pass. The requirements below replace that with one system that keeps serving offline and posts every order, delivery and stock count as it happens.",
      solutions: Object.fromEntries(dto.tiers.map((t) => [t.key, "Point of sale, kitchen display, inventory with recipes, double-entry finance with vendors and purchasing, and reporting with plain-English questions, for one branch, with the access model ready for a second."])),
      timeline: "Delivery follows six stages over about 26 weeks: we confirm scope with you, build in two-week increments you can see, test against the acceptance criteria below, introduce the system to each role, and support it for eight weeks after launch.",
      assumptions: ["Foodpanda partner API access for the Riverside branch is confirmed before Build starts.", "Opening balances and the current menu with recipes are provided in the agreed spreadsheet format."],
      terms: model.BRIEF_DEFAULT_TERMS,
    },
  });
  ctx.log(`proposals: seeded ${SAMPLE_BRIEF_TITLE} (${reference}, Brief · Single version · No pricing)`);
}
