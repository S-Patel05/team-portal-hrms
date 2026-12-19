import "server-only";
import { loadRegion } from "@/modules/settings/region";

/**
 * Module "demos" service (Actor-first DAL). Owner: EXPORTS. DEMO-01..03.
 *
 * - Generation is requested per tier of a scope set over ONE baselined spec version (the
 *   client audience view; no pricing ever reaches the prompt) and runs in the worker.
 * - Each (document, tier) has numbered, immutable versions; a demo is STALE when its spec
 *   version is no longer the document's current baseline. Regenerate creates a new version.
 * - Proposal options (PROP-01 scope sets) generate one demo each (`requestDemosForProposal`):
 *   the tier name is the option's client-facing name, the tier key is positional ("option-1"),
 *   and the demo is stale when the proposal moves to another baseline or the option's scope or
 *   name changes (scope hash). Versions are numbered per option.
 * - Tier names are client-facing and copied from the document's version names exactly as set (no word
 *   list), with the same hard rules as everywhere (required, 40 characters at most). The switcher shortens names
 *   over 20 characters for display only (full name as the tooltip). A single-version document gets one demo
 *   with a static chip showing the version name instead of a switcher.
 * - Viewing mints a signed URL on the separate demo origin (sandboxed iframe, strict CSP);
 *   download serves the stored file as an attachment. Every request/download is audited.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { assertCanaryNotThrottled } from "@/modules/exports/canary-guard";
import { DomainError, NotFoundError } from "@/platform/errors";
import { jobQueue } from "@/platform/jobs";
import { employees } from "@/modules/org/schema";
import { assertProjectAccess } from "@/modules/clients/service";
import * as specs from "@/modules/specs/service";
import { specBaselines, specDocuments } from "@/modules/specs/schema";
import { loadExportSource } from "@/modules/exports/source";
import { withoutFrameSections, isBaselinedState } from "@/modules/exports/frame";
import { proposalDemoSource, proposalIdForClientDocument, proposalScopes } from "@/modules/proposals/service";
import { OPTION_NAME_MAX_CHARS, optionNameIssue } from "@/modules/proposals/model";
import { demos, type DemoRow, type DemoTierScope } from "./schema";
import { buildBrief, suggestTiers, type BriefModule } from "./brief";
import { frameUrl } from "./frame-token";
import type { DemoValidationReport } from "./report";

export const GENERATE_JOB = "demos.generate";

export interface DemoDTO {
  id: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionLabel: string;
  tierKey: string;
  tierName: string;
  moduleNames: string[];
  lockedModuleNames: string[];
  demoVersion: number;
  status: DemoRow["status"];
  stale: boolean;
  /** Set for demos of a proposal option. */
  proposalId: string | null;
  proposalTierId: string | null;
  sizeBytes: number | null;
  htmlSha256: string | null;
  validation: Omit<DemoValidationReport, "thumbnail"> | null;
  hasThumbnail: boolean;
  provider: string | null;
  model: string | null;
  attempts: number;
  error: string | null;
  requestedByName: string;
  createdAt: string;
  finishedAt: string | null;
}

export interface DemoPlanDocument {
  documentId: string;
  title: string;
  versionId: string;
  versionLabel: string;
  modules: Pick<BriefModule, "blockId" | "title" | "classification">[];
  moduleReqCounts: Record<string, number>;
  suggestedTiers: { key: string; name: string; moduleIds: string[] }[];
}

/**
 * Why `name` cannot label a demo tier, or null. The same hard rules as every version name (required, at most 40
 * characters); the demo's switcher shortens names over 20 characters for display and keeps the full name as its
 * tooltip, so no shorter limit applies here (user decision 2026-11-24).
 */
export function demoTierNameIssue(name: string): string | null {
  return optionNameIssue(name, { maxChars: OPTION_NAME_MAX_CHARS });
}

/** Scope fingerprint of a proposal option: name + pinned spec version + requirement ids. */
export function scopeHashOf(input: { name: string; specVersionId: string; scopeBlockIds: readonly string[] }): string {
  const canonical = JSON.stringify({ n: input.name.trim(), v: input.specVersionId, s: [...input.scopeBlockIds].sort() });
  return createHash("sha256").update(canonical).digest("hex");
}

/** Baselined documents of a project with their modules and suggested tiers (for the dialog). */
export async function demoPlan(actor: Actor, projectId: string): Promise<DemoPlanDocument[]> {
  authorize(actor, "exports.create");
  await assertProjectAccess(actor, projectId, "read");
  const docs = await specs.listDocuments(actor, { projectId });
  const out: DemoPlanDocument[] = [];
  for (const d of docs) {
    if (!d.currentBaseline || d.kind !== "srs") continue;
    const source = await loadExportSource(actor, d.id, d.currentBaseline.versionId, "client");
    const view = withoutFrameSections(source.view);
    const brief = buildBrief({ defaultCurrency: (await loadRegion()).baseCurrency, blocks: view.blocks, client: source.meta.clientName, project: source.meta.projectName, documentTitle: d.title, specVersion: source.meta.versionLabel, contentHash: source.meta.contentHash });
    if (!brief.modules.length) continue;
    out.push({
      documentId: d.id,
      title: d.title,
      versionId: d.currentBaseline.versionId,
      versionLabel: source.meta.versionLabel,
      modules: brief.modules.map((m) => ({ blockId: m.blockId, title: m.title, classification: m.classification })),
      moduleReqCounts: Object.fromEntries(brief.modules.map((m) => [m.blockId, m.requirements.length])),
      suggestedTiers: suggestTiers(brief),
    });
  }
  return out;
}

export interface RequestDemosInput {
  documentId: string;
  versionId: string;
  tiers: { key: string; name: string; moduleIds: string[] }[];
  /** Tier keys to generate now (default: all). */
  generate?: string[];
}

interface QueuedTier {
  key: string;
  name: string;
  moduleIds: string[];
  proposalId?: string;
  proposalTierId?: string;
  scopeHash?: string;
}

const normalizeKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 32) || "tier";

/** Queue one demo per wanted tier of a scope set over one baselined spec version. */
async function queueDemos(actor: Actor, input: { documentId: string; versionId: string; tiers: QueuedTier[]; generate?: string[] }): Promise<{ ids: string[] }> {
  authorize(actor, "exports.create");
  assertWritable(actor);
  for (const t of input.tiers) {
    const issue = demoTierNameIssue(t.name);
    if (issue) throw new DomainError(`${t.name.trim() || "An option"}: ${issue}`, { tiers: [issue] });
  }
  // Repeated pricing-canary blocks on this document pause further copies for people without pricing.view.
  await assertCanaryNotThrottled(actor, input.documentId);
  const source = await loadExportSource(actor, input.documentId, input.versionId, "client");
  if (!source.meta.versionId || !isBaselinedState(source.meta.versionState)) throw new DomainError("Demos are generated from a baselined version.");
  await assertProjectAccess(actor, source.meta.projectId, "contribute");
  const view = withoutFrameSections(source.view);
  const brief = buildBrief({ defaultCurrency: (await loadRegion()).baseCurrency, blocks: view.blocks, client: source.meta.clientName, project: source.meta.projectName, documentTitle: source.meta.title, specVersion: source.meta.versionLabel, contentHash: source.meta.contentHash });
  const valid = new Set(brief.modules.map((m) => m.blockId));
  const nameOf = new Map(brief.modules.map((m) => [m.blockId, m.title]));
  const tiers = input.tiers
    .map((t) => ({ ...t, key: normalizeKey(t.key), name: t.name.trim(), moduleIds: t.moduleIds.filter((m) => valid.has(m)) }))
    .filter((t) => t.moduleIds.length > 0);
  if (tiers.length === 0) throw new DomainError("Give at least one tier one or more modules.");
  if (tiers.length > 4) throw new DomainError("A demo set has at most four tiers.");
  if (new Set(tiers.map((t) => t.key)).size !== tiers.length || new Set(tiers.map((t) => t.name.toLowerCase())).size !== tiers.length) {
    throw new DomainError("Tier names must be different.");
  }
  const wanted = new Set(input.generate?.length ? input.generate.map(normalizeKey) : tiers.map((t) => t.key));
  const allTiers = tiers.map((t) => ({ key: t.key, name: t.name, moduleIds: t.moduleIds }));

  return db.transaction(async (tx) => {
    const ids: string[] = [];
    for (const t of tiers) {
      if (!wanted.has(t.key)) continue;
      const [{ next }] = (
        t.proposalTierId
          ? await tx.execute(sql`select coalesce(max(demo_version), 0) + 1 as next from demos where proposal_tier_id = ${t.proposalTierId}`)
          : await tx.execute(sql`select coalesce(max(demo_version), 0) + 1 as next from demos where document_id = ${input.documentId} and tier_key = ${t.key} and proposal_tier_id is null`)
      ).rows as { next: number }[];
      const scope: DemoTierScope = {
        key: t.key,
        name: t.name,
        moduleIds: t.moduleIds,
        moduleNames: t.moduleIds.map((m) => nameOf.get(m) ?? ""),
        lockedModuleNames: brief.modules.filter((m) => !t.moduleIds.includes(m.blockId)).map((m) => m.title),
        allTiers,
      };
      const [row] = await tx
        .insert(demos)
        .values({
          projectId: source.meta.projectId,
          documentId: input.documentId,
          versionId: input.versionId,
          versionLabel: source.meta.versionLabel,
          specContentHash: source.meta.contentHash,
          tierKey: t.key,
          tierName: t.name,
          scope,
          proposalId: t.proposalId ?? null,
          proposalTierId: t.proposalTierId ?? null,
          scopeHash: t.scopeHash ?? null,
          demoVersion: Number(next),
          requestedBy: actor.employeeId,
        })
        .returning({ id: demos.id });
      await jobQueue.enqueue(GENERATE_JOB, { demoId: row.id }, { tx });
      await audit(actor, "demo.request", { type: "demo", id: row.id }, { documentId: input.documentId, versionId: input.versionId, tier: t.key, proposalId: t.proposalId ?? null }, { tx });
      ids.push(row.id);
    }
    return { ids };
  });
}

/** Demos for a hand-built scope set over a specification (the exports page dialog). */
export async function requestDemos(actor: Actor, input: RequestDemosInput): Promise<{ ids: string[] }> {
  return queueDemos(actor, { documentId: input.documentId, versionId: input.versionId, tiers: input.tiers, generate: input.generate });
}

/**
 * One demo per option of a proposal (DEMO-01 via PROP-01): the scope set is the proposal's
 * options over its pinned baseline; a demo tier holds the modules with at least one in-scope
 * requirement. Options that touch no module are skipped and reported.
 */
export async function requestDemosForProposal(actor: Actor, input: { proposalId: string; tierIds?: string[] }): Promise<{ ids: string[]; skipped: string[] }> {
  authorize(actor, "exports.create");
  assertWritable(actor);
  const src = await proposalDemoSource(actor, input.proposalId);
  if (src.status === "archived") throw new DomainError("This proposal is archived.");
  const tiers = src.tiers.map((t) => {
    const scope = new Set(t.scopeBlockIds);
    return {
      key: `option-${t.position + 1}`,
      name: t.name,
      moduleIds: src.groups.filter((g) => g.isModule && g.items.some((i) => scope.has(i.blockId))).map((g) => g.id),
      proposalId: src.proposalId,
      proposalTierId: t.id,
      scopeHash: scopeHashOf({ name: t.name, specVersionId: src.specVersionId, scopeBlockIds: t.scopeBlockIds }),
    };
  });
  for (const t of tiers) {
    const issue = demoTierNameIssue(t.name);
    if (issue) throw new DomainError(`${t.name.trim() || "A version"}: ${issue} Rename it on the Versions & setup tab, then generate again.`, { tiers: [issue] });
  }
  const wanted = input.tierIds?.length ? tiers.filter((t) => input.tierIds!.includes(t.proposalTierId)) : tiers;
  if (!wanted.length) throw new NotFoundError("Option not found.");
  const generate = wanted.filter((t) => t.moduleIds.length > 0).map((t) => t.key);
  if (!generate.length) throw new DomainError("None of the chosen options includes a module of the specification, so there is nothing to demonstrate.");
  const { ids } = await queueDemos(actor, { documentId: src.specDocumentId, versionId: src.specVersionId, tiers, generate });
  return { ids, skipped: wanted.filter((t) => t.moduleIds.length === 0).map((t) => t.name) };
}

async function currentBaselineVersions(documentIds: string[]): Promise<Map<string, string | null>> {
  if (!documentIds.length) return new Map();
  const rows = await db
    .select({ id: specDocuments.id, versionId: specBaselines.versionId })
    .from(specDocuments)
    .leftJoin(specBaselines, eq(specBaselines.id, specDocuments.currentBaselineId))
    .where(inArray(specDocuments.id, documentIds));
  return new Map(rows.map((r) => [r.id, r.versionId ?? null]));
}

type StaleInput = Pick<DemoRow, "documentId" | "versionId" | "proposalId" | "proposalTierId" | "scopeHash">;

/**
 * Staleness (DEMO-03) for a batch of demos. Spec demos: the document's current baseline moved.
 * Proposal demos: the proposal was archived or re-pinned, or the option was removed, renamed or
 * re-scoped since the demo was requested.
 */
async function stalenessOf(rows: readonly StaleInput[]): Promise<(r: StaleInput) => boolean> {
  const specDocs = [...new Set(rows.filter((r) => !r.proposalId).map((r) => r.documentId))];
  const [current, scopes] = await Promise.all([currentBaselineVersions(specDocs), proposalScopes(rows.filter((r) => r.proposalId).map((r) => r.proposalId!))]);
  return (r) => {
    if (!r.proposalId) {
      const c = current.get(r.documentId) ?? null;
      return Boolean(c && c !== r.versionId);
    }
    const s = scopes.get(r.proposalId);
    if (!s || s.status === "archived" || s.specVersionId !== r.versionId) return true;
    const tier = s.tiers.find((t) => t.id === r.proposalTierId);
    if (!tier) return true;
    return scopeHashOf({ name: tier.name, specVersionId: s.specVersionId, scopeBlockIds: tier.scopeBlockIds }) !== r.scopeHash;
  };
}

function toDTO(r: DemoRow, extra: { title: string; requestedByName: string | null; stale: boolean }): DemoDTO {
  const v = r.validation;
  return {
    id: r.id,
    documentId: r.documentId,
    documentTitle: extra.title,
    versionId: r.versionId,
    versionLabel: r.versionLabel,
    tierKey: r.tierKey,
    tierName: r.tierName,
    moduleNames: r.scope.moduleNames,
    lockedModuleNames: r.scope.lockedModuleNames,
    demoVersion: r.demoVersion,
    status: r.status,
    stale: extra.stale,
    proposalId: r.proposalId,
    proposalTierId: r.proposalTierId,
    sizeBytes: r.sizeBytes,
    htmlSha256: r.htmlSha256,
    validation: v ? (({ thumbnail: _t, ...rest }) => rest)(v) : null,
    hasThumbnail: r.status === "ready",
    provider: r.provider,
    model: r.model,
    attempts: r.attempts,
    error: r.error,
    requestedByName: extra.requestedByName ?? "Unknown",
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
  };
}

const { html: _html, validation: _validation, ...demoListCols } = getTableColumns(demos);
const listCols = {
  d: demos,
  title: specDocuments.title,
  requestedByName: employees.displayName,
};

export async function listDemos(actor: Actor, projectId: string): Promise<DemoDTO[]> {
  authorize(actor, "exports.create");
  await assertProjectAccess(actor, projectId, "read");
  const rows = await db
    .select({ d: demoListCols, validation: sql<DemoValidationReport | null>`${demos.validation} - 'thumbnail'`, title: specDocuments.title, requestedByName: employees.displayName })
    .from(demos)
    .innerJoin(specDocuments, eq(specDocuments.id, demos.documentId))
    .leftJoin(employees, eq(employees.id, demos.requestedBy))
    .where(eq(demos.projectId, projectId))
    .orderBy(desc(demos.createdAt))
    .limit(200);
  const isStale = await stalenessOf(rows.map((r) => r.d));
  const readable = new Map<string, boolean>();
  const out: DemoDTO[] = [];
  for (const r of rows) {
    if (!readable.has(r.d.documentId)) readable.set(r.d.documentId, await specs.canReadDocument(actor, r.d.documentId));
    if (!readable.get(r.d.documentId)) continue;
    out.push(toDTO({ ...r.d, html: null, validation: r.validation } as DemoRow, { title: r.title, requestedByName: r.requestedByName, stale: isStale(r.d) }));
  }
  return out;
}

export interface ProposalOptionDemo {
  tierId: string;
  tierName: string;
  /** Latest demo of the option (any status), or null when none was requested yet. */
  demo: { id: string; status: DemoRow["status"]; demoVersion: number; stale: boolean; error: string | null; createdAt: string } | null;
}

/** Latest demo per option of a proposal (proposal overview). Needs exports.create. */
export async function listProposalDemos(actor: Actor, proposalId: string): Promise<ProposalOptionDemo[]> {
  authorize(actor, "exports.create");
  const src = await proposalDemoSource(actor, proposalId);
  if (!(await specs.canReadDocument(actor, src.specDocumentId))) return src.tiers.map((t) => ({ tierId: t.id, tierName: t.name, demo: null }));
  const rows = await db
    .select({ id: demos.id, status: demos.status, demoVersion: demos.demoVersion, error: demos.error, createdAt: demos.createdAt, documentId: demos.documentId, versionId: demos.versionId, proposalId: demos.proposalId, proposalTierId: demos.proposalTierId, scopeHash: demos.scopeHash })
    .from(demos)
    .where(eq(demos.proposalId, src.proposalId))
    .orderBy(desc(demos.demoVersion));
  const isStale = await stalenessOf(rows);
  return src.tiers.map((t) => {
    const latest = rows.find((r) => r.proposalTierId === t.id);
    return {
      tierId: t.id,
      tierName: t.name,
      demo: latest ? { id: latest.id, status: latest.status, demoVersion: latest.demoVersion, stale: isStale(latest), error: latest.error, createdAt: latest.createdAt.toISOString() } : null,
    };
  });
}

async function demoForActor(actor: Actor, demoId: string): Promise<{ row: DemoRow; title: string; requestedByName: string | null }> {
  authorize(actor, "exports.create");
  const [r] = await db.select(listCols).from(demos).innerJoin(specDocuments, eq(specDocuments.id, demos.documentId)).leftJoin(employees, eq(employees.id, demos.requestedBy)).where(eq(demos.id, demoId)).limit(1);
  if (!r) throw new NotFoundError("Demo not found.");
  await assertProjectAccess(actor, r.d.projectId, "read");
  if (!(await specs.canReadDocument(actor, r.d.documentId))) throw new NotFoundError("Demo not found.");
  return { row: r.d, title: r.title, requestedByName: r.requestedByName };
}

export async function getDemo(actor: Actor, demoId: string): Promise<DemoDTO & { thumbnail: string | null; projectId: string }> {
  const { row, title, requestedByName } = await demoForActor(actor, demoId);
  const isStale = await stalenessOf([row]);
  return { ...toDTO(row, { title, requestedByName, stale: isStale(row) }), thumbnail: row.validation?.thumbnail ?? null, projectId: row.projectId };
}

/** Signed URL on the demo origin for the in-app sandboxed viewer. */
export async function demoViewerUrl(actor: Actor, demoId: string): Promise<{ url: string }> {
  const { row } = await demoForActor(actor, demoId);
  if (row.status !== "ready") throw new DomainError("This demo is not ready.");
  await audit(actor, "demo.view", { type: "demo", id: demoId }, { tier: row.tierKey });
  return { url: frameUrl(row.id) };
}

/** The stored HTML for download (audited). */
export async function demoDownload(actor: Actor, demoId: string): Promise<{ html: string; filename: string }> {
  const { row, title } = await demoForActor(actor, demoId);
  if (row.status !== "ready" || !row.html) throw new DomainError("This demo is not ready.");
  await audit(actor, "demo.download", { type: "demo", id: demoId }, { tier: row.tierKey, sha256: row.htmlSha256 });
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return { html: row.html, filename: `${slug(title)}-${slug(row.tierName)}-demo-${slug(row.versionLabel)}-v${row.demoVersion}.html` };
}

/**
 * Regenerate one demo as a new version. Spec demos: optionally against the current baseline.
 * Proposal demos always follow the proposal's CURRENT option scope and pinned baseline.
 */
export async function regenerateDemo(actor: Actor, demoId: string, opts: { useCurrentBaseline?: boolean } = {}): Promise<{ ids: string[] }> {
  const { row } = await demoForActor(actor, demoId);
  if (row.proposalId && row.proposalTierId) {
    const { ids } = await requestDemosForProposal(actor, { proposalId: row.proposalId, tierIds: [row.proposalTierId] });
    return { ids };
  }
  let versionId = row.versionId;
  if (opts.useCurrentBaseline) {
    const current = (await currentBaselineVersions([row.documentId])).get(row.documentId);
    if (!current) throw new DomainError("The document has no current baseline.");
    versionId = current;
  }
  return requestDemos(actor, { documentId: row.documentId, versionId, tiers: row.scope.allTiers, generate: [row.tierKey] });
}

/** Server-side lookup for the demo-origin route (token already verified). */
export async function demoHtmlForFrame(demoId: string): Promise<string | null> {
  const [r] = await db.select({ html: demos.html, status: demos.status }).from(demos).where(and(eq(demos.id, demoId), eq(demos.status, "ready"))).limit(1);
  return r?.html ?? null;
}

/**
 * Ready, current demos that a share link of `documentId` may embed (the share dialog filters
 * them by the selected version). A specification offers its own demos (each listed under the
 * version it was generated from). A proposal's client document offers the current demos of the
 * proposal's options, listed under the document's current issue: older issues embed none.
 */
export async function readyDemosForDocument(actor: Actor, documentId: string): Promise<{ id: string; tierName: string; versionId: string; versionLabel: string; demoVersion: number }[]> {
  authorize(actor, "exports.create");
  if (!(await specs.canReadDocument(actor, documentId))) return [];
  const proposalId = await proposalIdForClientDocument(documentId);
  if (!proposalId) {
    return db
      .select({ id: demos.id, tierName: demos.tierName, versionId: demos.versionId, versionLabel: demos.versionLabel, demoVersion: demos.demoVersion })
      .from(demos)
      .where(and(eq(demos.documentId, documentId), eq(demos.status, "ready"), isNull(demos.proposalTierId)))
      .orderBy(desc(demos.createdAt));
  }
  const current = (await currentBaselineVersions([documentId])).get(documentId);
  if (!current) return [];
  const rows = await db
    .select({ id: demos.id, tierName: demos.tierName, versionLabel: demos.versionLabel, demoVersion: demos.demoVersion, documentId: demos.documentId, versionId: demos.versionId, proposalId: demos.proposalId, proposalTierId: demos.proposalTierId, scopeHash: demos.scopeHash })
    .from(demos)
    .where(and(eq(demos.proposalId, proposalId), eq(demos.status, "ready")))
    .orderBy(desc(demos.createdAt));
  const isStale = await stalenessOf(rows);
  return rows.filter((r) => !isStale(r)).map((r) => ({ id: r.id, tierName: r.tierName, versionId: current, versionLabel: r.versionLabel, demoVersion: r.demoVersion }));
}

/**
 * Share links (DEMO-03 / DOC-05): may this demo be embedded in a link pinned to `target`?
 * Ready only. A specification's link embeds a demo generated from that exact version. A
 * proposal's link embeds a current (not stale) demo of that proposal, and only in the
 * document's current issue. The caller has already authorized the link.
 */
export async function assertDemoShareable(demoId: string, target: { documentId: string; versionId: string | null; kind: "spec" | "proposal" | "blueprint" }): Promise<void> {
  const [d] = await db
    .select({ id: demos.id, status: demos.status, documentId: demos.documentId, versionId: demos.versionId, proposalId: demos.proposalId, proposalTierId: demos.proposalTierId, scopeHash: demos.scopeHash })
    .from(demos)
    .where(eq(demos.id, demoId));
  if (!d || d.status !== "ready") throw new DomainError("That demo is not ready.");
  if (target.kind === "proposal") {
    const proposalId = await proposalIdForClientDocument(target.documentId);
    if (!proposalId || d.proposalId !== proposalId) throw new DomainError("That demo belongs to another document.");
    const current = (await currentBaselineVersions([target.documentId])).get(target.documentId);
    if (!target.versionId || current !== target.versionId) throw new DomainError("Demos can be embedded only in the current issue of the proposal.");
    if ((await stalenessOf([d]))(d)) throw new DomainError("That demo is out of date: the option's scope or baseline changed. Regenerate it before sharing.");
    return;
  }
  if (d.documentId !== target.documentId || d.proposalTierId) throw new DomainError("That demo belongs to another document.");
  if (d.versionId !== target.versionId) throw new DomainError("That demo was generated from another version. Share the version it was made from, or regenerate the demo.");
}
