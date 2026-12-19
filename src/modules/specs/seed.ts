import { and, asc, eq, sql } from "drizzle-orm";
import type { SeedContext, SeedModule } from "@/platform/seed-types";
import type { Actor } from "@/platform/authz/actor";
import type { Block } from "./model/blocks";

/**
 * Module "specs" idempotent seed. Owner: SPECS.
 *
 * Drives the REAL service workflow (no direct inserts) so the seeded history is exactly
 * what the product would produce: a restaurant system spec authored by the BA, reviewed by
 * the engineering lead, baselined by the Manager, changed through an approved client
 * change request (Baseline 2), with a second change request in progress and a pending
 * review in a reviewer's approval inbox. A smaller draft spec for a second client shows
 * the cross-project list. Timestamps are then spread over the last few weeks (dev only).
 */
const CORE_PROJECT_FALLBACK = "01938f2a-4c1e-7000-8000-000000000001";
const MARINE_PROJECT_FALLBACK = "01938f2a-4c1e-7000-8000-000000000002";
export const SAMPLE_SPEC_TITLE = "TableTop v2 Restaurant System: Software Requirements Specification";
const MARINE_TITLE = "Harbor Point Marine: Service Portal Specification";

async function projectIdFor(ctx: SeedContext, namePattern: string, fallback: string): Promise<string> {
  // The ENGINE module owns `projects`; reuse a seeded project when it exists.
  try {
    const exists = await ctx.db.execute(sql`select to_regclass('public.projects') is not null as ok`);
    if ((exists.rows[0] as { ok: boolean } | undefined)?.ok) {
      const r = await ctx.db.execute(sql`select id::text as id from projects where name ilike ${namePattern} limit 1`);
      const id = (r.rows[0] as { id?: string } | undefined)?.id;
      if (id) return id;
    }
  } catch {
    /* projects table shape unknown: use the fallback id */
  }
  return fallback;
}

export const seed: SeedModule = {
  name: "specs",
  async run(ctx) {
    const svc = await import("./service");
    const content = await import("./seed-content");
    const { specDocuments, specDrafts } = await import("./schema");
    const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
    const { decideApproval } = await import("@/platform/approvals");

    const actor = async (code: string): Promise<Actor> => {
      const id = ctx.employeeIdByCode.get(code);
      if (!id) throw new Error(`specs seed: employee ${code} missing`);
      const a = await loadActorForEmployee(id, { userId: null, sessionId: null });
      if (!a) throw new Error(`specs seed: cannot load actor ${code}`);
      return a;
    };
    const [aisha, tobias, leah, diego] = await Promise.all([actor("EMP-011"), actor("EMP-003"), actor("EMP-004"), actor("EMP-008")]);

    const coreProject = await projectIdFor(ctx, "%restaurant%", CORE_PROJECT_FALLBACK);
    const marineProject = await projectIdFor(ctx, "%marine%", MARINE_PROJECT_FALLBACK);

    const [existing] = await ctx.db
      .select({ id: specDocuments.id })
      .from(specDocuments)
      .where(and(eq(specDocuments.title, SAMPLE_SPEC_TITLE)))
      .limit(1);
    if (existing) {
      ctx.log("specs: sample specifications already present");
      return;
    }

    const draftOf = async (documentId: string) => {
      const [d] = await ctx.db.select().from(specDrafts).where(eq(specDrafts.documentId, documentId));
      return d;
    };
    // Like the editor: actors without pricing.view never see (or send) pricing_ref blocks.
    const save = async (who: Actor, documentId: string, blocks: Block[]) => {
      const d = await draftOf(documentId);
      const sendable = who.permissions.has("pricing.view") ? blocks : blocks.filter((b) => b.type !== "pricing_ref");
      const res = await svc.saveDraft(who, documentId, { rev: d.rev, blocks: sendable });
      return res.blocks;
    };
    const find = <T extends Block["type"]>(blocks: Block[], id: string) => blocks.find((b) => b.id === id) as Extract<Block, { type: T }>;

    // ---------------------------------------------------------------- v1 by the BA
    const { id: docId } = await svc.createDocument(aisha, {
      projectId: coreProject,
      projectName: "TableTop v2 Restaurant System",
      clientName: "Saffron House Restaurants",
      title: SAMPLE_SPEC_TITLE,
      summary: "POS, kitchen display, inventory, finance and plain-English reporting for a single-branch restaurant, ready for a second branch.",
      kind: "srs",
      docCode: "TABL",
      template: "blank",
    });
    await svc.setMember(aisha, docId, { employeeId: leah.employeeId, role: "editor" });
    await svc.setMember(aisha, docId, { employeeId: diego.employeeId, role: "editor" });

    const spec = content.restaurantSpecV1();
    const r = spec.refs;
    let blocks = await save(aisha, docId, spec.blocks);
    // the Manager adds the pricing placeholder (only pricing.view holders can)
    await save(tobias, docId, spec.blocks);
    const v1 = await svc.saveVersion(aisha, docId, { note: "First complete draft for internal review" });

    // ---------------------------------------------------------------- review of v1 by the engineering lead
    const due = new Date(Date.now() + 3 * 86_400_000);
    const { ids: [review1] } = await svc.assignReview(tobias, docId, {
      ref: v1.id,
      reviewerIds: [leah.employeeId],
      dueAt: due,
      instructions: "Check that each module fits what Imran asked for and that the targets are feasible on the on-site server within the 17-week plan.",
    });
    const rv = await svc.getReview(leah, review1);
    for (const s of rv.sections) {
      if (s.id === r.reportingHeading.id) {
        await svc.saveReviewMark(leah, review1, {
          sectionBlockId: s.id,
          status: "issue",
          requirementFit: true,
          feasible: false,
          note: "A 7 s P95 for natural-language answers is not realistic on the on-site server once the schema slice grows. 10 s P95 is achievable with query caching.",
        });
      } else {
        await svc.saveReviewMark(leah, review1, { sectionBlockId: s.id, status: "ok" });
      }
    }
    const t1 = await svc.addComment(leah, docId, {
      blockId: r.nlqLatency.id,
      body: "7 s P95 is optimistic once the schema slice is large. Can we agree 10 s with Imran?",
      quote: "P95 ≤ 7 s",
      viewingLabel: "v1",
    });
    await svc.submitReview(leah, review1, {
      verdict: "changes_requested",
      summary: "Fits the brief. Two things before baseline: relax the NLQ latency target to 10 s P95, and close the service-charge question so POS and finance can be estimated.",
    });

    // ---------------------------------------------------------------- v2: review feedback addressed
    blocks = content.patch<Extract<Block, { type: "nfr" }>>(blocks, r.nlqLatency.id, (b) => ({ ...b, threshold: "P95 ≤ 10 s; hard ceiling 20 s" }));
    blocks = content.patch<Extract<Block, { type: "assumption" }>>(blocks, r.apiKeyAssumption.id, (b) => ({ ...b, acknowledged: true }));
    blocks = content.patch<Extract<Block, { type: "open_question" }>>(blocks, r.serviceChargeQuestion.id, (b) => ({
      ...b,
      status: "answered",
      answer: "Opt-in service charge of 5% on dine-in orders only; a cashier can remove it at the guest's request with a reason.",
    }));
    const serviceCharge = content.req(
      "Optional service charge on dine-in",
      "Dine-in orders add a 5% service charge by default; the cashier can remove it at the guest's request with a reason, and removals appear in the till close report.",
      { provenance: content.client("Service charge is 5% on dine-in only, and guests can ask for it to be taken off.", "Email from owner, 2026-09-29"), classification: "build" },
    );
    blocks = content.insertAfter(blocks, find(blocks, r.tillClose.id).id, serviceCharge);
    blocks = await save(aisha, docId, blocks);
    const v2 = await svc.saveVersion(aisha, docId, { note: "Addressed review feedback: NLQ target, service charge" });
    await svc.addComment(aisha, docId, { blockId: r.nlqLatency.id, threadId: t1.id, body: "Agreed with Imran on 10 s P95. Updated in v2.", viewingLabel: "Working draft" });
    await svc.setThreadResolved(aisha, docId, t1.id, true, "v2");

    // ---------------------------------------------------------------- Baseline 1 by the Manager
    await svc.baselineDocument(tobias, docId, { ref: v2.id });

    // ---------------------------------------------------------------- CR-001: client asks for Foodpanda
    const cr1 = await svc.raiseChangeRequest(tobias, docId, {
      title: "Import Foodpanda orders into the POS",
      whatChanged: "Foodpanda orders arrive in the POS order queue and print in the kitchen like any takeaway order. Moves Foodpanda (only) from out of scope into scope. Drops the customer-facing display, which the client confirmed they will not install.",
      why: "About half of evening orders come through Foodpanda and staff retype each one, which causes errors and delays at the pass.",
      requestedBySource: "client",
      requestedByName: "Imran Qureshi (owner, Saffron House)",
      scopeImpact: "moderate",
      scopeImpactNote: "One new integration and one new user story in the POS module; one could-have requirement withdrawn.",
      timelineImpactDays: 6,
      timelineImpactNote: "Adds 6 working days to M2 for the Foodpanda partner API and testing.",
      hasPriceImpact: true,
    });
    await svc.startChangeRequest(aisha, docId, cr1.id);
    blocks = (await draftOf(docId)).body.blocks;
    blocks = content.patch<Extract<Block, { type: "list" }>>(blocks, r.outOfScope.id, (b) => ({
      ...b,
      items: b.items.map((it) =>
        it[0]?.text.startsWith("Delivery platform") ? [{ text: "Delivery platform integrations other than Foodpanda order import (Uber Eats, Careem)" }] : it,
      ),
    }));
    blocks = content.patch<Extract<Block, { type: "requirement" }>>(blocks, r.customerDisplay.id, (b) => ({ ...b, status: "withdrawn" }));
    const foodpanda = content.req(
      "Foodpanda orders arrive in the POS",
      "Orders placed on Foodpanda for this branch appear in the POS takeaway queue within 60 seconds with items mapped to the menu, print in the kitchen, and settle against the Foodpanda clearing account.",
      { provenance: content.client("Half our evening orders come through Foodpanda and my staff retype every one of them.", "Call with owner, 2026-10-14"), classification: "connect" },
    );
    const foodpandaStory = content.story(
      "Accept a Foodpanda order",
      "cashier",
      "to accept or reject an incoming Foodpanda order from the POS",
      "the kitchen starts it without anyone retyping it",
      [
        content.ac("happy", "a Foodpanda order for 2 items that exist on the menu", "it arrives", "it appears in the takeaway queue within 60 s and prints on the kitchen printer once accepted"),
        content.ac("negative", "a Foodpanda order containing an item not mapped to the menu", "it arrives", "it is held with “Map item” and the manager is notified; nothing prints"),
        content.ac("boundary", "the restaurant is closed for the business day", "a Foodpanda order arrives", "it is rejected automatically with the reason “Restaurant closed”"),
      ],
      { provenance: content.inferred("Derived from the client's request; acceptance flow follows the Foodpanda partner process."), classification: "connect" },
    );
    blocks = content.insertAfter(blocks, r.offlineStory.id, foodpanda, foodpandaStory);
    blocks = await save(aisha, docId, blocks);
    await svc.submitChangeRequest(aisha, docId, cr1.id);
    const { specChangeRequests } = await import("./schema");
    const [cr1Row] = await ctx.db.select().from(specChangeRequests).where(eq(specChangeRequests.id, cr1.id));
    await decideApproval(tobias, { requestId: cr1Row.approvalRequestId!, decision: "approved", comment: "Agreed with Imran, including the 6-day extension to M2." });
    blocks = (await draftOf(docId)).body.blocks;
    const foodpandaKey = blocks.find((b) => b.id === foodpanda.id);
    await svc.addComment(tobias, docId, {
      blockId: foodpanda.id,
      body: `Before kickoff, confirm Foodpanda partner API access for this branch${foodpandaKey && "reqKey" in foodpandaKey ? ` (${foodpandaKey.reqKey})` : ""}. Without it we fall back to their tablet and this becomes a manual step.`,
      viewingLabel: "Working draft",
    });

    // ---------------------------------------------------------------- CR-002 in progress (internal)
    const cr2 = await svc.raiseChangeRequest(aisha, docId, {
      title: "Split the till close report by payment method",
      whatChanged: "The till close report shows expected and counted amounts per payment method (cash, card terminal, Foodpanda settlement) instead of cash only.",
      why: "Branch managers reconcile card terminal slips separately today; the report should match how they close the day.",
      requestedBySource: "internal",
      requestedByName: "Aisha Bello",
      scopeImpact: "minor",
      scopeImpactNote: "Changes one requirement in the POS module.",
      timelineImpactDays: 1,
      timelineImpactNote: "",
    });
    await svc.startChangeRequest(aisha, docId, cr2.id);
    blocks = (await draftOf(docId)).body.blocks;
    blocks = content.patch<Extract<Block, { type: "requirement" }>>(blocks, r.tillClose.id, (b) => ({
      ...b,
      statement:
        "When a cashier closes a till session, the POS shows expected amounts per payment method (cash, card terminal, Foodpanda settlement), the cashier enters counted cash and card slip totals, and any variance is posted to the cash-over/short account with the cashier's name.",
    }));
    blocks = content.insertAfter(
      blocks,
      r.printerQuestion.id,
      content.question("Should card tips be shown separately from card sales in the till close report?", {
        blocking: true,
        area: "Point of sale",
        owner: "Imran Qureshi (client)",
        whyItMatters: "Tips are a liability to staff, not revenue; mixing them changes the variance.",
      }),
    );
    await save(aisha, docId, blocks);

    // ---------------------------------------------------------------- review of Baseline 2, pending
    const [{ id: v3Id }] = await ctx.db.execute(sql`select id::text as id from spec_versions where document_id = ${docId} and state = 'baselined' limit 1`).then((x) => x.rows as { id: string }[]);
    await svc.assignReview(tobias, docId, {
      ref: v3Id,
      reviewerIds: [diego.employeeId],
      dueAt: new Date(Date.now() + 2 * 86_400_000),
      instructions: "Backend feasibility of the Foodpanda integration and offline sync within M2.",
    });
    await svc.addComment(diego, docId, {
      blockId: r.offlineStory.id,
      body: "What happens to stock depletion for an order voided offline after another terminal already settled it? We should say which wins.",
      viewingLabel: "Working draft",
    });

    // ---------------------------------------------------------------- second client: draft only
    const { id: marineId } = await svc.createDocument(leah, {
      projectId: marineProject,
      projectName: "Harbor Point Marine: Service Portal",
      clientName: "Harbor Point Marine",
      title: MARINE_TITLE,
      summary: "Work orders, maintenance plans and technician time for a yacht servicing team, keeping their accounting package.",
      kind: "srs",
      docCode: "HPM",
      template: "blank",
    });
    await save(leah, marineId, content.marineSpecBlocks());
    await svc.saveVersion(leah, marineId, { note: "Intake draft" });

    await spreadHistory(ctx, [docId, marineId]);
    ctx.log("specs: seeded TableTop v2 spec (2 baselines, CR-001 approved, CR-002 in progress, 2 reviews) and a Harbor Point draft");
  },
};

/**
 * Dev-only: spread the seeded history over the last ~4 weeks so the drift log, versions
 * and reviews read like a real engagement. Uses session_replication_role=replica (the
 * dev role is superuser) to bypass the immutability triggers for this one-time shaping.
 */
async function spreadHistory(ctx: SeedContext, documentIds: string[]) {
  const { specDriftEvents } = await import("./schema");
  try {
    await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      for (const [di, documentId] of documentIds.entries()) {
        const events = await tx.select().from(specDriftEvents).where(eq(specDriftEvents.documentId, documentId)).orderBy(asc(specDriftEvents.id));
        if (events.length === 0) continue;
        const end = Date.now() - (di === 0 ? 3 : 30) * 3_600_000;
        const start = end - (di === 0 ? 26 : 6) * 86_400_000;
        // events written in the same transaction share a timestamp: keep them together
        const moments = [...new Set(events.map((e) => e.createdAt.getTime()))];
        const step = (end - start) / Math.max(moments.length - 1, 1);
        const at = (i: number) => {
          const t = new Date(start + i * step);
          // land inside PKT office hours (09:00–19:00 PKT = 04:00–14:00 UTC)
          const h = t.getUTCHours();
          if (h < 4 || h > 14) t.setUTCHours(4 + (i % 9), (i * 17) % 60, 0, 0);
          // moving into office hours must never push an event past `end` (i.e. into the future)
          while (t.getTime() > end) t.setUTCDate(t.getUTCDate() - 1);
          return t;
        };
        const times = events.map((e) => ({ e, t: at(moments.indexOf(e.createdAt.getTime())) }));
        for (const { e, t } of times) {
          await tx.execute(sql`update spec_drift_events set created_at = ${t} where id = ${e.id}`);
          if (e.kind === "document_created") await tx.execute(sql`update spec_documents set created_at = ${t} where id = ${documentId}`);
          if (e.kind === "version_saved" && e.versionId) await tx.execute(sql`update spec_versions set created_at = ${t} where id = ${e.versionId}`);
          if (e.kind === "baseline_created" && e.baselineId) {
            await tx.execute(sql`update spec_baselines set approved_at = ${t} where id = ${e.baselineId}`);
            await tx.execute(sql`update spec_versions set baselined_at = ${t} where id = ${e.versionId}`);
          }
          if (e.kind === "cr_raised" && e.changeRequestId) await tx.execute(sql`update spec_change_requests set created_at = ${t}, updated_at = ${t} where id = ${e.changeRequestId}`);
          if ((e.kind === "cr_approved" || e.kind === "cr_rejected") && e.changeRequestId) {
            await tx.execute(sql`update spec_change_requests set decided_at = ${t}, updated_at = ${t} where id = ${e.changeRequestId}`);
            await tx.execute(sql`update approval_requests set decided_at = ${t} where subject_id = ${e.changeRequestId}`);
          }
          if (e.kind === "cr_submitted" && e.changeRequestId) await tx.execute(sql`update approval_requests set created_at = ${t} where subject_id = ${e.changeRequestId}`);
        }
        const last = times[times.length - 1].t;
        // supersession happens when the next baseline is created
        await tx.execute(sql`update spec_versions v set superseded_at = b.approved_at from spec_baselines b where v.document_id = ${documentId} and v.state = 'superseded' and b.document_id = v.document_id and b.number = v.baseline_no + 1`);
        // reviews follow their assignment / submission events (in order)
        const assigned = times.filter((x) => x.e.kind === "review_assigned");
        const submitted = times.filter((x) => x.e.kind === "review_submitted");
        const reviews = await tx.execute(sql`select id::text as id, status::text as status, approval_request_id::text as req from spec_review_assignments where document_id = ${documentId} order by created_at, id`);
        for (const [i, row] of (reviews.rows as { id: string; status: string; req: string | null }[]).entries()) {
          const a = assigned[i]?.t;
          if (!a) continue;
          const s = row.status === "submitted" ? submitted.shift()?.t : undefined;
          await tx.execute(
            sql`update spec_review_assignments set created_at = ${a}, updated_at = ${s ?? a}, submitted_at = ${s ?? null}, due_at = ${row.status === "submitted" ? new Date(a.getTime() + 3 * 86_400_000) : sql`due_at`} where id = ${row.id}`,
          );
          if (row.req) await tx.execute(sql`update approval_requests set created_at = ${a}, decided_at = ${s ?? null} where id = ${row.req}`);
        }
        // comments: first thread during the v1 review, replies on the next version, the rest recently
        const comments = await tx.execute(sql`select id::text as id from spec_comments where document_id = ${documentId} order by id`);
        const ids = (comments.rows as { id: string }[]).map((c) => c.id);
        const commentTimes = [submitted[0]?.t ?? assigned[0]?.t, times.find((x) => x.e.kind === "baseline_created")?.t, new Date(last.getTime() - 86_400_000), new Date(last.getTime() + 3_600_000)];
        for (const [i, cid] of ids.entries()) {
          const t = commentTimes[i] ?? last;
          if (!t) continue;
          await tx.execute(sql`update spec_comments set created_at = ${new Date(t.getTime() - 2 * 3_600_000)} where id = ${cid}`);
          await tx.execute(sql`update spec_comments set resolved_at = ${commentTimes[1] ?? t}::timestamptz where id = ${cid} and resolved_at is not null`);
        }
        await tx.execute(sql`update spec_documents set updated_at = ${last} where id = ${documentId}`);
        await tx.execute(sql`update spec_drafts set updated_at = ${last} where document_id = ${documentId}`);
        await tx.execute(sql`update spec_req_keys set created_at = ${times[0].t} where document_id = ${documentId}`);
      }
    });
  } catch (e) {
    ctx.log(`specs: kept seed timestamps as-is (${(e as Error).message})`);
  }
}
