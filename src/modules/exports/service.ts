import "server-only";

/**
 * Module "exports" service (Actor-first DAL). Owner: EXPORTS. DOC-02/03/06, PROP-06.
 *
 * - `requestExport` authorizes (exports.create + document access + audience permission),
 *   pins the brand-kit version, and either re-serves an existing artifact for a baselined
 *   version (DOC-06, cache key version+format+audience+kit+template) or queues a render job
 *   in the same transaction. Priced copies (manager, client_priced) exist only for documents
 *   that carry commercial terms (a proposal's client document) and are NEVER re-served:
 *   prices can change after the document version was issued, so each request renders anew. Every request, re-serve and download is audited; a priced
 *   client copy additionally writes `export.pricing_included`.
 * - Rendering happens in the worker (`render.ts`), never in the request path.
 */
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { DomainError, NotFoundError } from "@/platform/errors";
import { jobQueue } from "@/platform/jobs";
import { createFileUrl } from "@/platform/storage";
import { employees } from "@/modules/org/schema";
import { assertProjectAccess } from "@/modules/clients/service";
import * as specs from "@/modules/specs/service";
import { activeKitRow, kitRowById, mayIssueSignedCopies } from "@/modules/brandkit/service";
import { shareLinks } from "@/modules/share/schema";
import { EXPORT_TEMPLATE_VERSION, exportArtifacts, type ExportArtifactRow, type ExportAudience, type ExportFormat } from "./schema";
import { assertAudienceAllowed, exportableVersions, loadExportSource } from "./source";
import { requireCommercialSection } from "./commercial";
import { embedSignatureAssets, isBaselinedState } from "./frame";
import { baselineVersionLabel } from "@/modules/specs/model/labels";
import { AUDIENCE_LABEL, audienceIncludesPricing } from "./model";
import { assertCanaryNotThrottled, GENERIC_BLOCKED_MESSAGE, PRICING_BLOCKED_MESSAGE } from "./canary-guard";

export const RENDER_JOB = "exports.render";

export interface ExportArtifactDTO {
  id: string;
  documentId: string;
  documentKind: "spec" | "proposal" | "blueprint";
  documentNumber: string;
  title: string;
  versionId: string | null;
  versionLabel: string;
  baselined: boolean;
  contentHash: string;
  format: ExportFormat;
  audience: ExportAudience;
  audienceLabel: string;
  includesPricing: boolean;
  kitVersion: number;
  pageSize: "letter" | "a4";
  status: "queued" | "rendering" | "ready" | "failed";
  pages: number | null;
  sizeBytes: number | null;
  fileSha256: string | null;
  checks: Record<string, unknown> | null;
  error: string | null;
  requestedByName: string;
  createdAt: string;
  finishedAt: string | null;
}

/** Which audiences may this actor see/download? (priced copies never reach non-pricing actors) */
export function visibleAudiences(actor: Actor): ExportAudience[] {
  const out: ExportAudience[] = ["internal", "client"];
  if (can(actor, "pricing.view")) out.push("manager", "client_priced");
  return out;
}

/**
 * Audiences the actor may REQUEST. Priced audiences additionally need a document that carries
 * commercial terms (a proposal's client document); the dialog offers them for proposals only
 * and `requestExport` refuses them for anything else.
 */
export function requestableAudiences(actor: Actor): ExportAudience[] {
  const out: ExportAudience[] = ["client", "internal"];
  if (can(actor, "pricing.view")) out.push("manager");
  if (can(actor, "pricing.view") && can(actor, "pricing.share_external")) out.push("client_priced");
  return out;
}

/** Used by the file access policy: concrete artifact, project access, audience permission. */
export async function canReadArtifact(actor: Actor, artifactId: string, fileId: string): Promise<boolean> {
  if (!can(actor, "exports.create")) return false;
  const [row] = await db.select().from(exportArtifacts).where(and(eq(exportArtifacts.id, artifactId), eq(exportArtifacts.fileId, fileId))).limit(1);
  if (!row || row.status !== "ready") return false;
  if (!visibleAudiences(actor).includes(row.audience)) return false;
  try {
    await assertProjectAccess(actor, row.projectId, "read");
    return await specs.canReadDocument(actor, row.documentId);
  } catch {
    return false;
  }
}

/**
 * Kit pinning (DOC-01 / PITFALLS G5): the first export or share of an immutable version pins
 * the kit that was active then; every later export of that version reuses the same kit, so
 * a signed baseline is always re-issued with the T&Cs that were in force when it went out.
 */
export async function pinnedKitFor(versionId: string | null): Promise<{ id: string; version: number; pageSize: "letter" | "a4"; timeZone: string }> {
  if (versionId) {
    const prior = await db.execute(sql`
      select k.id::text as id, k.version, k.page_size as "pageSize", k.time_zone as "timeZone", x.at from (
        select kit_id, created_at as at from export_artifacts where version_id = ${versionId} and status <> 'failed'
        union all
        select kit_id, created_at as at from share_links where version_id = ${versionId}
      ) x join brand_kits k on k.id = x.kit_id order by x.at asc limit 1`);
    const r = prior.rows[0] as { id: string; version: number; pageSize: "letter" | "a4"; timeZone: string } | undefined;
    if (r) return { id: r.id, version: r.version, pageSize: r.pageSize, timeZone: r.timeZone };
  }
  const active = await activeKitRow();
  if (!active) throw new DomainError("Set up the brand and legal kit before exporting. An admin can do this in Admin → Brand & legal kit.");
  return { id: active.id, version: active.version, pageSize: active.pageSize, timeZone: active.timeZone };
}

export interface RequestExportInput {
  documentId: string;
  /** Version id or "draft". */
  versionRef: string;
  format: ExportFormat;
  audience: ExportAudience;
}

export async function requestExport(actor: Actor, input: RequestExportInput): Promise<{ artifactId: string; reused: boolean; status: ExportArtifactRow["status"] }> {
  authorize(actor, "exports.create");
  assertWritable(actor);
  assertAudienceAllowed(actor, input.audience);
  // Repeated pricing-canary blocks on this document pause further copies for people without pricing.view.
  await assertCanaryNotThrottled(actor, input.documentId);
  const source = await loadExportSource(actor, input.documentId, input.versionRef, input.audience);
  const { meta } = source;
  const baselined = Boolean(meta.versionId) && isBaselinedState(meta.versionState);
  const priced = audienceIncludesPricing(input.audience);
  // A priced copy must carry commercial terms (never a mislabelled copy without them).
  if (priced) await requireCommercialSection(actor, { documentId: meta.documentId, versionId: meta.versionId, audience: input.audience });
  const kit = await pinnedKitFor(meta.versionId);
  // DOC-STYLE D10: the signature and seal print only for the pinned kit's signed-copy issuers (Owner by default).
  const kitRow = await kitRowById(kit.id);
  const signed = Boolean(kitRow) && embedSignatureAssets(meta, input.audience, await mayIssueSignedCopies(kitRow!, actor.employeeId));

  return db.transaction(async (tx) => {
    // DOC-06 re-serve: baselined, price-free copies only (prices are not part of the version).
    if (baselined && !priced) {
      const [existing] = await tx
        .select()
        .from(exportArtifacts)
        .where(
          and(
            eq(exportArtifacts.versionId, meta.versionId!),
            eq(exportArtifacts.format, input.format),
            eq(exportArtifacts.audience, input.audience),
            eq(exportArtifacts.kitId, kit.id),
            eq(exportArtifacts.templateVersion, EXPORT_TEMPLATE_VERSION),
            eq(exportArtifacts.signed, signed),
            ne(exportArtifacts.status, "failed"),
          ),
        )
        .limit(1);
      if (existing) {
        await audit(actor, "export.reserve", { type: "export_artifact", id: existing.id }, { format: input.format, audience: input.audience, versionId: meta.versionId, kitVersion: kit.version }, { tx, sensitive: priced });
        return { artifactId: existing.id, reused: true, status: existing.status };
      }
    }
    const [row] = await tx
      .insert(exportArtifacts)
      .values({
        projectId: meta.projectId,
        documentId: meta.documentId,
        documentKind: meta.kind,
        versionId: meta.versionId,
        versionLabel: meta.versionLabel,
        versionState: meta.versionState,
        baselined,
        contentHash: meta.contentHash,
        format: input.format,
        audience: input.audience,
        includesPricing: priced,
        signed,
        templateVersion: EXPORT_TEMPLATE_VERSION,
        kitId: kit.id,
        kitVersion: kit.version,
        pageSize: kit.pageSize,
        documentNumber: meta.documentNumber,
        title: meta.title,
        requestedBy: actor.employeeId,
      })
      .returning({ id: exportArtifacts.id, status: exportArtifacts.status });
    await jobQueue.enqueue(RENDER_JOB, { artifactId: row.id }, { tx });
    await audit(
      actor,
      "export.request",
      { type: "export_artifact", id: row.id },
      { documentId: meta.documentId, versionId: meta.versionId, format: input.format, audience: input.audience, kitVersion: kit.version },
      { tx, sensitive: priced },
    );
    if (input.audience === "client_priced") {
      await audit(actor, "export.pricing_included", { type: "export_artifact", id: row.id }, { documentId: meta.documentId, versionId: meta.versionId, format: input.format }, { tx, sensitive: true });
    }
    return { artifactId: row.id, reused: false, status: row.status };
  });
}

/**
 * What a viewer may learn from a stored artifact. The pricing-canary failure reason and any count of priced
 * values are pricing information: a viewer without pricing.view sees the generic message and a bare "passed".
 */
function viewerSafe(actor: Actor, r: Pick<ExportArtifactRow, "error" | "checks">): { error: string | null; checks: Record<string, unknown> | null } {
  if (can(actor, "pricing.view")) return { error: r.error, checks: r.checks ?? null };
  const error = r.error && (r.error === PRICING_BLOCKED_MESSAGE || /pricing (check|canary)/i.test(r.error)) ? GENERIC_BLOCKED_MESSAGE : r.error;
  const checks = r.checks ? { ...r.checks } : null;
  if (checks && typeof checks.pricingCanary === "string" && checks.pricingCanary.startsWith("passed")) checks.pricingCanary = "passed";
  return { error, checks };
}

function toDTO(actor: Actor, r: ExportArtifactRow & { requestedByName: string | null }): ExportArtifactDTO {
  const safe = viewerSafe(actor, r);
  return {
    id: r.id,
    documentId: r.documentId,
    documentKind: r.documentKind,
    documentNumber: r.documentNumber,
    title: r.title,
    versionId: r.versionId,
    versionLabel: r.versionLabel,
    baselined: r.baselined,
    contentHash: r.contentHash,
    format: r.format,
    audience: r.audience,
    audienceLabel: AUDIENCE_LABEL[r.audience],
    includesPricing: r.includesPricing,
    kitVersion: r.kitVersion,
    pageSize: r.pageSize,
    status: r.status,
    pages: r.pages,
    sizeBytes: r.sizeBytes,
    fileSha256: r.fileSha256,
    checks: safe.checks,
    error: safe.error,
    requestedByName: r.requestedByName ?? "Unknown",
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
  };
}

const artifactSelect = { a: exportArtifacts, requestedByName: employees.displayName };

/** Artifacts for a project the actor may see (manager copies hidden without pricing.view). */
export async function listProjectExports(actor: Actor, projectId: string): Promise<ExportArtifactDTO[]> {
  authorize(actor, "exports.create");
  await assertProjectAccess(actor, projectId, "read");
  const rows = await db
    .select(artifactSelect)
    .from(exportArtifacts)
    .leftJoin(employees, eq(employees.id, exportArtifacts.requestedBy))
    .where(and(eq(exportArtifacts.projectId, projectId), inArray(exportArtifacts.audience, visibleAudiences(actor))))
    .orderBy(desc(exportArtifacts.createdAt))
    .limit(200);
  const readable = new Map<string, boolean>();
  const out: ExportArtifactDTO[] = [];
  for (const r of rows) {
    if (!readable.has(r.a.documentId)) readable.set(r.a.documentId, await specs.canReadDocument(actor, r.a.documentId));
    if (readable.get(r.a.documentId)) out.push(toDTO(actor, { ...r.a, requestedByName: r.requestedByName }));
  }
  return out;
}

export async function getExport(actor: Actor, artifactId: string): Promise<ExportArtifactDTO> {
  authorize(actor, "exports.create");
  const [r] = await db.select(artifactSelect).from(exportArtifacts).leftJoin(employees, eq(employees.id, exportArtifacts.requestedBy)).where(eq(exportArtifacts.id, artifactId)).limit(1);
  if (!r || !visibleAudiences(actor).includes(r.a.audience)) throw new NotFoundError("Export not found.");
  await assertProjectAccess(actor, r.a.projectId, "read");
  if (!(await specs.canReadDocument(actor, r.a.documentId))) throw new NotFoundError("Export not found.");
  return toDTO(actor, { ...r.a, requestedByName: r.requestedByName });
}

/** Mint a 60-second download URL for a ready artifact (re-served bytes, never re-rendered). */
export async function exportDownloadUrl(actor: Actor, artifactId: string): Promise<{ url: string }> {
  const dto = await getExport(actor, artifactId);
  if (dto.status !== "ready") throw new DomainError("This export is not ready yet.");
  const [row] = await db.select({ fileId: exportArtifacts.fileId }).from(exportArtifacts).where(eq(exportArtifacts.id, artifactId));
  if (!row?.fileId) throw new NotFoundError("Export file not found.");
  const url = await createFileUrl(actor, row.fileId, { ttlSeconds: 60 });
  await audit(actor, "export.download", { type: "export_artifact", id: artifactId }, { format: dto.format, audience: dto.audience, versionId: dto.versionId }, { sensitive: dto.includesPricing });
  return { url };
}

/** Retry a failed render as a NEW artifact (the failed row is immutable evidence). */
export async function retryExport(actor: Actor, artifactId: string) {
  const dto = await getExport(actor, artifactId);
  if (dto.status !== "failed") throw new DomainError("Only failed exports can be retried.");
  return requestExport(actor, { documentId: dto.documentId, versionRef: dto.versionId ?? "draft", format: dto.format, audience: dto.audience });
}

// ------------------------------------------------------------------ page data

export interface ExportableDocument {
  id: string;
  kind: "srs" | "proposal" | "blueprint";
  docCode: string;
  title: string;
  currentBaselineLabel: string | null;
  versions: Awaited<ReturnType<typeof exportableVersions>>;
  /** For a Brief's or Proposal's client document: its setup (pricing off = no priced client copy). */
  setup: { docKind: "brief" | "proposal"; versionsMode: "single" | "multiple"; versionCount: number; includePricing: boolean } | null;
}

/** Documents (with exportable versions) in a project, for the export dialog. */
export async function exportableDocuments(actor: Actor, projectId: string): Promise<ExportableDocument[]> {
  authorize(actor, "exports.create");
  await assertProjectAccess(actor, projectId, "read");
  const docs = await specs.listDocuments(actor, { projectId });
  const { clientDocumentSetups } = await import("@/modules/proposals/service");
  const setups = await clientDocumentSetups(docs.filter((d) => d.kind === "proposal").map((d) => d.id));
  const out: ExportableDocument[] = [];
  for (const d of docs) {
    const st = setups.get(d.id);
    out.push({
      id: d.id,
      kind: d.kind,
      docCode: d.docCode,
      title: d.title,
      currentBaselineLabel: d.currentBaseline ? baselineVersionLabel(d.currentBaseline.number, `v${d.currentBaseline.versionNo}`) : null,
      versions: await exportableVersions(actor, d.id),
      setup: st ? { docKind: st.docKind, versionsMode: st.versionsMode, versionCount: st.versionCount, includePricing: st.includePricing } : null,
    });
  }
  return out;
}

/** Counts for the exports page header. */
export async function exportStats(actor: Actor, projectId: string) {
  authorize(actor, "exports.create");
  await assertProjectAccess(actor, projectId, "read");
  const [r] = await db
    .select({
      artifacts: sql<number>`count(*) filter (where ${exportArtifacts.status} = 'ready')::int`,
      baselined: sql<number>`count(*) filter (where ${exportArtifacts.status} = 'ready' and ${exportArtifacts.baselined})::int`,
      pending: sql<number>`count(*) filter (where ${exportArtifacts.status} in ('queued','rendering'))::int`,
    })
    .from(exportArtifacts)
    .where(and(eq(exportArtifacts.projectId, projectId), inArray(exportArtifacts.audience, visibleAudiences(actor))));
  const [links] = await db
    .select({ active: sql<number>`count(*) filter (where ${shareLinks.revokedAt} is null and ${shareLinks.expiresAt} > now())::int` })
    .from(shareLinks)
    .where(eq(shareLinks.projectId, projectId));
  return { ...r, activeLinks: links?.active ?? 0 };
}

