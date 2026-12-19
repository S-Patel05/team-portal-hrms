/**
 * `pnpm canary:e2e` — HTTP-level pricing canary (PROP-04 release gate, companion to
 * tests/integration/pricing-canary.db.test.ts).
 *
 * Against a RUNNING app (BASE_URL, dev login enabled) on a seeded database (DATABASE_URL):
 *   1. creates a throwaway "Pricing canary" proposal on SH-TABL and prices every tier with
 *      sentinel amounts (987654321 / 739173 minor units) and the PRICE_CANARY_7391 text,
 *      plus a sentinel change-request impact, and asks a dev (EMP-005) to review it;
 *   2. signs in as Employee (EMP-005), Team Lead (EMP-004) and Admin without the pricing grant
 *      (EMP-002) and fetches every proposal page as rendered HTML AND as RSC flight data,
 *      the dashboard, approvals, notifications, the pricing route (must 404) and the project
 *      SSE stream, failing on any sentinel;
 *   3. positive control: the Manager (EMP-003) sees the sentinel on the pricing page;
 *   4. deletes the throwaway proposal and its prices (dev/CI databases only).
 * Exit code 1 on any leak.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, closeDb } from "../src/platform/db/client";
import { pricingDb, pricingPool } from "../src/platform/db/pricing-client";
import { loadActorForEmployee } from "../src/platform/authz/load-actor";
import { employees } from "../src/modules/org/schema";
import { projects } from "../src/modules/clients/schema";
import { specDocuments } from "../src/modules/specs/schema";
import { proposals } from "../src/modules/proposals/schema";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TEXT = "PRICE_CANARY_7391";
const PATTERNS = [/PRICE_CANARY_7391/, /7,?391\.73/, /739173/, /987654321/, /9,?876,?543\.21/];
const strip = (s: string) => s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>").replace(/\b[0-9a-f]{32,}\b/gi, "<hex>");
const leak = (s: string) => PATTERNS.find((p) => p.test(strip(s)))?.source ?? null;

async function actorByCode(code: string) {
  const [e] = await db.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, code));
  if (!e) throw new Error(`employee ${code} not seeded`);
  const a = await loadActorForEmployee(e.id, { userId: null, sessionId: null });
  if (!a) throw new Error(`cannot load ${code}`);
  return a;
}

async function signIn(employeeId: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/dev/sign-in`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ employeeId }),
    redirect: "manual",
  });
  if (res.status !== 200) throw new Error(`dev sign-in failed (${res.status}); is DEV_LOGIN=1 set on the server?`);
  return (res.headers.getSetCookie?.() ?? []).map((s) => s.split(";")[0]).join("; ");
}

async function readSse(url: string, cookie: string, ms: number): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  let out = "";
  try {
    const res = await fetch(url, { headers: { cookie, accept: "text/event-stream" }, signal: ctrl.signal });
    const reader = res.body?.getReader();
    const dec = new TextDecoder();
    while (reader) {
      const { value, done } = await reader.read();
      if (done) break;
      out += dec.decode(value);
    }
  } catch {
    /* aborted after the window */
  } finally {
    clearTimeout(timer);
  }
  return out;
}

const CANARY_TITLE = "Pricing canary (CI)";

/** Hard-delete a throwaway canary proposal with its review requests, notifications and prices (dev/CI only). */
async function removeCanaryProposal(proposalId: string) {
  const { proposals, proposalTiers, proposalEvents, proposalNarrativeVersions, proposalReviews, proposalEstimates } = await import("../src/modules/proposals/schema");
  const { tierPrices, priceLineItems, paymentMilestones, priceEvents, commercialTerms, priceValidity, supportInclusions, addonPrices, supportRates, inclusions, clientCostEstimates } = await import("../src/modules/pricing/schema");
  const { approvalRequests, approvalSteps } = await import("../src/platform/approvals/schema");
  const { notifications } = await import("../src/platform/notifications/schema");
  const reviews = await db.select({ req: proposalReviews.approvalRequestId }).from(proposalReviews).where(eq(proposalReviews.proposalId, proposalId));
  const reqIds = reviews.map((r) => r.req).filter((x): x is string => Boolean(x));
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    if (reqIds.length) {
      await tx.delete(notifications).where(inArray(notifications.entityId, reqIds));
      await tx.delete(approvalSteps).where(inArray(approvalSteps.requestId, reqIds));
      await tx.delete(approvalRequests).where(inArray(approvalRequests.id, reqIds));
    }
    await tx.delete(notifications).where(sql`${notifications.href} like ${`%${proposalId}%`}`);
    await tx.delete(proposalReviews).where(eq(proposalReviews.proposalId, proposalId));
    await tx.delete(proposalEvents).where(eq(proposalEvents.proposalId, proposalId));
    await tx.delete(proposalNarrativeVersions).where(eq(proposalNarrativeVersions.proposalId, proposalId));
    await tx.delete(proposalEstimates).where(eq(proposalEstimates.proposalId, proposalId));
    await tx.delete(proposalTiers).where(eq(proposalTiers.proposalId, proposalId));
    await tx.delete(proposals).where(eq(proposals.id, proposalId));
  });
  await pricingDb.transaction(async (ptx) => {
    await ptx.execute(sql`set local session_replication_role = replica`);
    await ptx.delete(priceLineItems).where(eq(priceLineItems.proposalId, proposalId));
    await ptx.delete(paymentMilestones).where(eq(paymentMilestones.proposalId, proposalId));
    await ptx.delete(tierPrices).where(eq(tierPrices.proposalId, proposalId));
    for (const t of [commercialTerms, priceValidity, supportInclusions, addonPrices, supportRates, inclusions, clientCostEstimates] as const) await ptx.delete(t).where(eq(t.proposalId, proposalId));
    await ptx.delete(priceEvents).where(eq(priceEvents.proposalId, proposalId));
  });
}

async function main() {
  // sweep throwaway proposals left by an interrupted earlier run
  const { proposals: proposalsTable } = await import("../src/modules/proposals/schema");
  for (const left of await db.select({ id: proposalsTable.id }).from(proposalsTable).where(eq(proposalsTable.title, CANARY_TITLE))) await removeCanaryProposal(left.id);

  const svc = await import("../src/modules/proposals/service");
  const pricing = await import("../src/modules/pricing/service");
  const specsSvc = await import("../src/modules/specs/service");
  const manager = await actorByCode("EMP-003");
  const [project] = await db.select().from(projects).where(eq(projects.code, "SH-TABL"));
  if (!project) throw new Error("SH-TABL not seeded");
  const [doc] = await db.select().from(specDocuments).where(and(eq(specDocuments.projectId, project.id), sql`${specDocuments.currentBaselineId} is not null`));
  if (!doc) throw new Error("no baselined spec on SH-TABL");

  // ---- 1. throwaway priced proposal
  const { id: proposalId } = await svc.createProposal(manager, { projectId: project.id, specDocumentId: doc.id, title: CANARY_TITLE, tierCount: 3 });
  const p = await svc.getProposal(manager, proposalId);
  for (const t of p.tiers) {
    await pricing.saveTierPricing(manager, {
      proposalId,
      tierId: t.id,
      currency: "USD",
      note: `${TEXT} note`,
      revision: 0,
      lines: [
        { kind: "fee", label: `${TEXT} build`, description: `${TEXT} description`, quantityHundredths: 100, unit: "fixed", unitMinor: 987654321 },
        { kind: "fee", label: "Support", description: "", quantityHundredths: 100, unit: "fixed", unitMinor: 739173 },
      ],
      milestones: [
        { label: `${TEXT} deposit`, trigger: `${TEXT} trigger`, percentBp: 5000 },
        { label: "Go-live", trigger: "On acceptance", percentBp: 5000 },
      ],
    });
  }
  // proposal-level commercial tables (add-ons, support, inclusions, client costs, payment terms, validity)
  await pricing.saveCommercialTerms(manager, {
    proposalId,
    revision: 0,
    currency: "USD",
    note: `${TEXT} terms note`,
    paymentDueDays: 3,
    latePaymentSuspendDays: 7,
    depositNonRefundable: true,
    delayPenaltyPerDayMinor: 739173,
    delayPenaltyCapBp: 1250,
    pricesValidUntil: null,
    addonValidityMonths: 12,
    freeSupportDays: 30,
    freeFixHundredthHours: 200,
    addons: [{ label: `${TEXT} add-on`, description: `${TEXT} add-on description`, amountMinor: 987654321, unit: "fixed" }],
    supportRates: [{ service: `${TEXT} support`, response: "Within 4 hours", rateMinor: 739173, unit: "per_incident" }],
    included: [`${TEXT} inclusion`],
    excluded: [`${TEXT} exclusion`],
    clientCosts: [{ item: `${TEXT} hosting`, amountMinor: 739173, costNote: "", cadence: "monthly" }],
  });
  const crs = (await specsSvc.listChangeRequests(manager, doc.id)).filter((c) => c.priceImpactRef);
  const crSnapshots = await pricing.getProposalPricing(manager, proposalId);
  const prevCr = new Map(crSnapshots.crImpacts.map((c) => [c.changeRequestId, c]));
  for (const c of crs) await pricing.saveCrPriceImpact(manager, { proposalId, changeRequestId: c.id, currency: "USD", deltaMinor: 739173, note: `${TEXT} CR` });
  const reviewer = await actorByCode("EMP-010");
  await svc.assignReviewers(manager, proposalId, { reviewerIds: [reviewer.employeeId], dueAt: new Date(Date.now() + 86_400_000) });

  const base = `/projects/${project.id}/proposals/${proposalId}`;
  const spec = `/projects/${project.id}/specs/${doc.id}`;
  const routes = [
    `/projects/${project.id}/proposals`,
    base,
    `${base}/scope`,
    `${base}/tiers`,
    `${base}/document`,
    `${base}/review`,
    `${base}/pricing`,
    spec,
    `${spec}/changes`,
    `${spec}/versions`,
    `${spec}/compare`,
    `${spec}/drift`,
    `${spec}/traceability`,
    `/projects/${project.id}/exports`,
    "/dashboard",
    "/approvals",
    "/notifications",
  ];
  // The issued proposal-kind client document, when the seeded proposal has one (an egress page of its own).
  const issued = (await db.select({ id: proposals.proposalDocumentId }).from(proposals).where(eq(proposals.projectId, project.id))).find((p) => p.id);
  if (issued?.id) routes.push(`/projects/${project.id}/specs/${issued.id}`);

  /**
   * Fetch a route as HTML, or as the RSC flight payload a client-side navigation receives. Next answers a bare
   * `RSC: 1` request with an empty 307 to `?_rsc`, so the flight request carries the cache-busting parameter and
   * must come back as 200 text/x-component with a body (or a deliberate 403/404): anything else is a failure,
   * never a silently "checked" empty string.
   */
  const fetchRoute = async (route: string, cookie: string, rsc: boolean): Promise<{ status: number; body: string; problem: string | null }> => {
    const url = rsc ? `${BASE}${route}${route.includes("?") ? "&" : "?"}_rsc` : BASE + route;
    let res = await fetch(url, { headers: { cookie, ...(rsc ? { RSC: "1" } : {}) }, redirect: "manual" });
    // Next may answer with the cache-busting value it expects for these headers: follow that one redirect only.
    const loc = res.headers.get("location");
    if (rsc && res.status >= 300 && res.status < 400 && loc && /[?&]_rsc\b/.test(loc)) res = await fetch(new URL(loc, BASE), { headers: { cookie, RSC: "1" }, redirect: "manual" });
    const body = await res.text();
    if (!rsc) return { status: res.status, body, problem: null };
    if (res.status === 403 || res.status === 404) return { status: res.status, body, problem: null };
    const type = res.headers.get("content-type") ?? "";
    if (res.status !== 200) return { status: res.status, body, problem: `unexpected status ${res.status}` };
    if (!type.includes("text/x-component")) return { status: res.status, body, problem: `content-type ${type || "missing"}` };
    if (!body.length) return { status: res.status, body, problem: "empty flight payload" };
    return { status: res.status, body, problem: null };
  };
  const failures: string[] = [];
  let checked = 0;

  try {
    // ---- 2. non-pricing audiences
    // EMP-010 employee/reviewer, EMP-004 team lead, EMP-005 admin without the pricing grant.
    for (const code of ["EMP-010", "EMP-004", "EMP-005"]) {
      const a = await actorByCode(code);
      if (a.permissions.has("pricing.view")) {
        failures.push(`${code} unexpectedly holds pricing.view; revoke the grant before running the canary`);
        continue;
      }
      const cookie = await signIn(a.employeeId);
      for (const r of routes) {
        for (const rsc of [false, true]) {
          const res = await fetchRoute(r, cookie, rsc);
          const body = res.body;
          if (res.problem) failures.push(`${code} RSC ${r}: ${res.problem}`);
          checked += 1;
          const hit = leak(body);
          if (hit) failures.push(`${code} ${rsc ? "RSC" : "HTML"} ${r}: matched /${hit}/`);
          if (r.endsWith("/pricing") && !rsc && res.status === 200 && !body.includes("NEXT_HTTP_ERROR_FALLBACK;404") && !/not found/i.test(body)) {
            failures.push(`${code} reached the pricing page (${res.status})`);
          }
        }
      }
      const sse = await readSse(`${BASE}/api/engine/projects/${project.id}/events`, cookie, 2500);
      const shell = await readSse(`${BASE}/api/realtime`, cookie, 1500);
      checked += 2;
      for (const [label, s] of [["project SSE", sse], ["realtime SSE", shell]] as const) {
        const hit = leak(s);
        if (hit) failures.push(`${code} ${label}: matched /${hit}/`);
      }
      console.log(`  ${code} (${a.role}): ${routes.length * 2 + 2} responses checked`);
    }

    // ---- 3. positive control
    const cookie = await signIn(manager.employeeId);
    const res = await fetch(BASE + `${base}/pricing`, { headers: { cookie } });
    const body = await res.text();
    if (!leak(body)) failures.push("positive control failed: the manager's pricing page does not show the sentinel (is the detector broken?)");
    else console.log("  EMP-003 (manager): sentinel visible on the pricing page (positive control)");
  } finally {
    // ---- 4. cleanup (dev/CI only): CR impacts first (pricing pool), then the throwaway proposal
    const { crPriceImpacts } = await import("../src/modules/pricing/schema");
    for (const c of crs) {
      const prev = prevCr.get(c.id);
      const restorable = prev && prev.deltaMinor !== null && !prev.note.includes(TEXT);
      if (restorable) await pricingDb.update(crPriceImpacts).set({ deltaMinor: prev.deltaMinor!, note: prev.note, currency: prev.currency }).where(eq(crPriceImpacts.changeRequestId, c.id));
      else await pricingDb.delete(crPriceImpacts).where(eq(crPriceImpacts.changeRequestId, c.id));
    }
    await removeCanaryProposal(proposalId);
  }

  console.log(`Pricing canary (HTTP): ${checked} responses checked.`);
  if (failures.length) {
    console.error(`PRICING LEAK: ${failures.length} problem(s)\n${failures.map((f) => `  - ${f}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    console.log("No pricing sentinel reached a non-pricing audience.");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
    await pricingPool.end().catch(() => undefined);
  });
