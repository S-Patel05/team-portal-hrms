import "server-only";

/**
 * Module "brandkit" service (Actor-first DAL). Owner: EXPORTS. DOC-01.
 *
 * Lifecycle: the setup flow edits the single DRAFT version (details → assets → terms →
 * review), then `publishDraft` stamps `published_at`; the row is immutable from then on
 * (DB trigger). The active kit is the highest published version. To change anything an
 * admin starts a new draft, which copies the active version. Exports and share links pin
 * the kit id/version they used.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { files } from "@/platform/storage/schema";
import { storeFile } from "@/platform/storage";
import { storageDriver } from "@/platform/storage/drivers";
import { employees } from "@/modules/org/schema";
import { findLegalNames, legalNameNeedles } from "@/modules/org/legal-name";
import { companySettings } from "@/modules/settings/schema";
import { getOwnerEmployeeId, isOwner } from "@/platform/authz/owner";
import { employeesWithPermission } from "@/platform/approvals/resolvers";
import { brandKits, type BrandKitRow } from "./schema";
import { BRANDKIT_ASSET_KINDS } from "./files";
import {
  ASSET_SLOTS,
  kitDetailsSchema,
  kitLegalSchema,
  kitProblems,
  type AssetSlot,
  type KitAssetDTO,
  type KitDTO,
  type KitDetailsInput,
  type KitLegalInput,
  type KitOverview,
} from "./model";

const SLOT_COLUMN = {
  logo: "logoFileId",
  letterhead: "letterheadFileId",
  seal: "sealFileId",
  signature: "signatureFileId",
} as const satisfies Record<AssetSlot, keyof BrandKitRow>;

const RASTER_TYPES = ["image/png", "image/jpeg"];
const MAX_ASSET_BYTES = 4 * 1024 * 1024;

// ================================================================== reads

/** The active (highest published) kit, or null before the one-time setup is finished. */
export async function activeKitRow(conn: DbOrTx = db): Promise<BrandKitRow | null> {
  const [row] = await conn.select().from(brandKits).where(isNotNull(brandKits.publishedAt)).orderBy(desc(brandKits.version)).limit(1);
  return row ?? null;
}

async function draftRow(conn: DbOrTx = db): Promise<BrandKitRow | null> {
  const [row] = await conn.select().from(brandKits).where(isNull(brandKits.publishedAt)).limit(1);
  return row ?? null;
}

export async function kitRowById(kitId: string, conn: DbOrTx = db): Promise<BrandKitRow | null> {
  const [row] = await conn.select().from(brandKits).where(eq(brandKits.id, kitId)).limit(1);
  return row ?? null;
}

/** Lightweight: is there a published kit, and which version? (export UI preconditions) */
export async function activeKitInfo(): Promise<{ id: string; version: number; publishedAt: string } | null> {
  const row = await activeKitRow();
  return row ? { id: row.id, version: row.version, publishedAt: row.publishedAt!.toISOString() } : null;
}

async function readFileBytes(fileId: string | null): Promise<{ bytes: Buffer; contentType: string; filename: string; sizeBytes: number; sha256: string } | null> {
  if (!fileId) return null;
  const [f] = await db.select().from(files).where(eq(files.id, fileId)).limit(1);
  if (!f || f.deletedAt) return null;
  const obj = await storageDriver().get(f.storageKey);
  const chunks: Buffer[] = [];
  for await (const c of obj.body) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
  return { bytes: Buffer.concat(chunks), contentType: f.contentType, filename: f.filename, sizeBytes: f.sizeBytes, sha256: f.sha256 };
}

const usageCounts = async (kitIds: string[]): Promise<Map<string, { exports: number; shareLinks: number }>> => {
  const out = new Map<string, { exports: number; shareLinks: number }>();
  if (kitIds.length === 0) return out;
  const ex = await db.execute(sql`select kit_id::text as id, count(*)::int as n from export_artifacts where kit_id = any(string_to_array(${kitIds.join(",")}, ',')::uuid[]) group by kit_id`);
  const sh = await db.execute(sql`select kit_id::text as id, count(*)::int as n from share_links where kit_id = any(string_to_array(${kitIds.join(",")}, ',')::uuid[]) group by kit_id`);
  for (const id of kitIds) out.set(id, { exports: 0, shareLinks: 0 });
  for (const r of ex.rows as { id: string; n: number }[]) out.get(r.id)!.exports = r.n;
  for (const r of sh.rows as { id: string; n: number }[]) out.get(r.id)!.shareLinks = r.n;
  return out;
};

// ================================================================== Owner, company facts, signatory rules (§9, §10)

/** The Owner by WORK name and designation: the default authorized signatory (BUILD-CONTRACT §10). */
async function ownerSignatoryDefault(conn: DbOrTx = db): Promise<{ name: string; title: string } | null> {
  const ownerId = await getOwnerEmployeeId(conn);
  if (!ownerId) return null;
  // Work name, never the legal name: the signatory prints on client documents (§9).
  const [o] = await conn.select({ name: employees.displayName, title: employees.designation }).from(employees).where(eq(employees.id, ownerId));
  return o ? { name: o.name, title: o.title } : null;
}

/** Company name and legal entity from company settings: the single source of truth (Settings → Company). */
async function companyFacts(conn: DbOrTx = db): Promise<{ companyName: string; legalEntityName: string } | null> {
  const [c] = await conn.select({ name: companySettings.name, legalName: companySettings.legalName }).from(companySettings).where(eq(companySettings.id, "company"));
  return c ? { companyName: c.name, legalEntityName: c.legalName } : null;
}

/** Blocking: the signatory field holds somebody's legal name (it prints on every client copy). */
async function signatoryLegalNameProblem(signatoryName: string, conn: DbOrTx = db): Promise<string | null> {
  if (!signatoryName.trim()) return null;
  return findLegalNames(signatoryName, await legalNameNeedles(conn)).length
    ? "The signatory must be named by their work name. A legal name never prints on client documents."
    : null;
}

/** Advisory: the Owner is the default authorized signatory; anyone else should be a deliberate choice. */
async function signatoryNote(signatoryName: string, conn: DbOrTx = db): Promise<string | null> {
  const owner = await ownerSignatoryDefault(conn);
  if (!owner || !signatoryName.trim()) return null;
  if (signatoryName.trim().toLowerCase() === owner.name.trim().toLowerCase()) return null;
  return `The authorized signatory is normally the Owner, ${owner.name}. Check that ${signatoryName.trim()} may sign for the company before publishing.`;
}

async function toDTO(actor: Actor, row: BrandKitRow, activeId: string | null, usage: Map<string, { exports: number; shareLinks: number }>, withPreviews: boolean): Promise<KitDTO> {
  const ownerId = await getOwnerEmployeeId();
  const issuerIds = row.signedCopyIssuerIds.length ? row.signedCopyIssuerIds : ownerId ? [ownerId] : [];
  const ids = [row.createdBy, row.publishedBy, ...issuerIds].filter((x): x is string => Boolean(x));
  const names = new Map<string, string>();
  if (ids.length) {
    const rows = await db
      .select({ id: employees.id, name: employees.displayName })
      .from(employees)
      .where(inArray(employees.id, ids));
    for (const r of rows) names.set(r.id, r.name); // work name (BUILD-CONTRACT §9)
  }
  const assets: KitDTO["assets"] = {};
  for (const slot of ASSET_SLOTS) {
    const fileId = row[SLOT_COLUMN[slot]];
    if (!fileId) continue;
    const meta = withPreviews ? await readFileBytes(fileId) : null;
    const [f] = withPreviews ? [] : await db.select({ filename: files.filename, sizeBytes: files.sizeBytes }).from(files).where(eq(files.id, fileId));
    const asset: KitAssetDTO = {
      slot,
      fileId,
      filename: meta?.filename ?? f?.filename ?? "file",
      sizeBytes: meta?.sizeBytes ?? f?.sizeBytes ?? 0,
      previewDataUrl: meta && actor.permissions.has("brandkit.manage") ? `data:${meta.contentType};base64,${meta.bytes.toString("base64")}` : null,
    };
    assets[slot] = asset;
  }
  return {
    id: row.id,
    version: row.version,
    status: row.publishedAt ? "published" : "draft",
    isActive: row.id === activeId,
    companyName: row.companyName,
    legalEntityName: row.legalEntityName,
    website: row.website,
    email: row.email,
    phone: row.phone,
    location: row.location,
    signatoryName: row.signatoryName,
    signatoryTitle: row.signatoryTitle,
    footerNote: row.footerNote,
    proposalWhyUs: row.proposalWhyUs,
    proposalCommitments: row.proposalCommitments,
    pageSize: row.pageSize,
    timeZone: row.timeZone,
    legalTitle: row.legalTitle,
    legalSections: row.legalSections,
    legalReviewPending: row.legalReviewPending,
    changeNote: row.changeNote,
    assets,
    createdAt: row.createdAt.toISOString(),
    createdByName: names.get(row.createdBy) ?? "Unknown",
    publishedAt: row.publishedAt?.toISOString() ?? null,
    publishedByName: row.publishedBy ? (names.get(row.publishedBy) ?? null) : null,
    usage: usage.get(row.id) ?? { exports: 0, shareLinks: 0 },
    signatoryNote: row.publishedAt ? null : await signatoryNote(row.signatoryName),
    signedCopyIssuers: issuerIds.map((id) => ({ id, name: names.get(id) ?? "Unknown" })),
    signedCopyIssuersDefault: row.signedCopyIssuerIds.length === 0,
  };
}

/** Admin overview: active kit, open draft, full version history (brandkit.manage). */
export async function getKitOverview(actor: Actor): Promise<KitOverview> {
  authorize(actor, "brandkit.manage");
  const rows = await db.select().from(brandKits).orderBy(desc(brandKits.version));
  const active = rows.find((r) => r.publishedAt) ?? null;
  const draft = rows.find((r) => !r.publishedAt) ?? null;
  const usage = await usageCounts(rows.map((r) => r.id));
  const activeDTO = active ? await toDTO(actor, active, active.id, usage, true) : null;
  const draftDTO = draft ? await toDTO(actor, draft, active?.id ?? null, usage, true) : null;
  const history: KitDTO[] = [];
  for (const r of rows.filter((x) => x.publishedAt)) history.push(r.id === active?.id && activeDTO ? activeDTO : await toDTO(actor, r, active?.id ?? null, usage, false));
  const draftProblems = draftDTO ? kitProblems({ ...draftDTO, hasLogo: Boolean(draftDTO.assets.logo) }) : [];
  const legal = draftDTO ? await signatoryLegalNameProblem(draftDTO.signatoryName) : null;
  return { active: activeDTO, draft: draftDTO, history, draftProblems: legal ? [...draftProblems, legal] : draftProblems };
}

// ================================================================== draft lifecycle

async function requireDraft(conn: DbOrTx = db): Promise<BrandKitRow> {
  const d = await draftRow(conn);
  if (!d) throw new NotFoundError("There is no draft kit. Start a new version first.");
  return d;
}

/**
 * First-setup defaults. Company name and legal entity come from company settings, and the
 * signatory from the Owner (work name + designation), at the moment the draft starts; these
 * contact facts are the fallback when company settings are missing.
 */
const DEFAULTS = {
  companyName: "Your company",
  legalEntityName: "Your company",
  website: "",
  email: "",
  phone: "",
  location: "",
  signatoryName: "",
  signatoryTitle: "",
  footerNote: "",
};

async function firstSetupDefaults(conn: DbOrTx): Promise<typeof DEFAULTS> {
  const [company, owner] = await Promise.all([companyFacts(conn), ownerSignatoryDefault(conn)]);
  return {
    ...DEFAULTS,
    ...(company ?? {}),
    ...(owner ? { signatoryName: owner.name, signatoryTitle: owner.title } : {}),
  };
}

/** Start a new draft version (copies the active kit, or company defaults for first setup). */
export async function startDraft(actor: Actor): Promise<{ id: string; version: number }> {
  authorize(actor, "brandkit.manage");
  assertWritable(actor);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('brandkit.draft'))`);
    const existing = await draftRow(tx);
    if (existing) return { id: existing.id, version: existing.version };
    const active = await activeKitRow(tx);
    const [{ next }] = (await tx.execute(sql`select coalesce(max(version), 0) + 1 as next from brand_kits`)).rows as { next: number }[];
    const base = active
      ? {
          companyName: active.companyName,
          legalEntityName: active.legalEntityName,
          website: active.website,
          email: active.email,
          phone: active.phone,
          location: active.location,
          signatoryName: active.signatoryName,
          signatoryTitle: active.signatoryTitle,
          signedCopyIssuerIds: active.signedCopyIssuerIds,
          footerNote: active.footerNote,
          proposalWhyUs: active.proposalWhyUs,
          proposalCommitments: active.proposalCommitments,
          pageSize: active.pageSize,
          timeZone: active.timeZone,
          legalTitle: active.legalTitle,
          legalSections: active.legalSections,
          legalReviewPending: active.legalReviewPending,
          logoFileId: active.logoFileId,
          letterheadFileId: active.letterheadFileId,
          sealFileId: active.sealFileId,
          signatureFileId: active.signatureFileId,
        }
      : await firstSetupDefaults(tx);
    const [row] = await tx
      .insert(brandKits)
      .values({ ...base, version: Number(next), createdBy: actor.employeeId })
      .returning({ id: brandKits.id, version: brandKits.version });
    await audit(actor, "brandkit.draft.start", { type: "brand_kit", id: row.id }, { version: row.version, from: active?.version ?? null }, { tx });
    return row;
  });
}

export async function updateDraftDetails(actor: Actor, input: KitDetailsInput): Promise<void> {
  authorize(actor, "brandkit.manage");
  assertWritable(actor);
  const data = kitDetailsSchema.parse(input);
  const legal = await signatoryLegalNameProblem(data.signatoryName);
  if (legal) throw new DomainError(legal, { signatoryName: ["Use the work name"] });
  const d = await requireDraft();
  await db.update(brandKits).set(data).where(and(eq(brandKits.id, d.id), isNull(brandKits.publishedAt)));
  const changed = (Object.keys(data) as (keyof typeof data)[]).filter((k) => String(d[k] ?? "") !== String(data[k] ?? ""));
  const signatoryChanged = d.signatoryName !== data.signatoryName || d.signatoryTitle !== data.signatoryTitle;
  // The signatory prints above the signature on every baselined client copy: a sensitive change (§10).
  await audit(
    actor,
    signatoryChanged ? "brandkit.draft.signatory" : "brandkit.draft.details",
    { type: "brand_kit", id: d.id },
    {
      fields: changed,
      ...(signatoryChanged ? { signatory: { from: `${d.signatoryName}, ${d.signatoryTitle}`, to: `${data.signatoryName}, ${data.signatoryTitle}` } } : {}),
    },
    { sensitive: signatoryChanged },
  );
}

// ================================================================== signed copies (DOC-STYLE D10)

/**
 * May `employeeId` issue final client copies that carry the signature image and seal of this kit version?
 * The kit's issuer list decides; an empty list means the Owner only (the default authorized signatory, §10).
 */
export async function mayIssueSignedCopies(row: Pick<BrandKitRow, "signedCopyIssuerIds">, employeeId: string, conn: DbOrTx = db): Promise<boolean> {
  if (row.signedCopyIssuerIds.length) return row.signedCopyIssuerIds.includes(employeeId);
  const owner = await getOwnerEmployeeId(conn);
  return owner !== null && owner === employeeId;
}

/** People who may be listed as signed-copy issuers: active employees who can export documents (work names). */
export async function signedCopyIssuerCandidates(actor: Actor): Promise<{ id: string; name: string; designation: string }[]> {
  authorize(actor, "brandkit.manage");
  const ids = await employeesWithPermission("exports.create");
  if (!ids.length) return [];
  return db
    .select({ id: employees.id, name: employees.displayName, designation: employees.designation })
    .from(employees)
    .where(inArray(employees.id, ids))
    .orderBy(employees.displayName);
}

/** Whether this actor may change the signed-copy issuer list (the Owner only). */
export async function canEditSignedCopyIssuers(actor: Actor): Promise<boolean> {
  return can(actor, "brandkit.manage") && (await isOwner(actor));
}

/**
 * Set who may issue signed client copies with the draft version (empty = the Owner only). Only the Owner may
 * change it: the signature and seal make a copy look signed by the company. Audited as sensitive.
 */
export async function updateDraftSignedCopyIssuers(actor: Actor, input: { employeeIds: string[] }): Promise<void> {
  authorize(actor, "brandkit.manage");
  assertWritable(actor);
  if (!(await isOwner(actor))) {
    await audit(actor, "brandkit.draft.signers", { type: "brand_kit" }, {}, { outcome: "denied", sensitive: true });
    throw new ForbiddenError("Only the Owner decides who may issue copies that carry the company signature and seal.");
  }
  const wanted = [...new Set(input.employeeIds)].slice(0, 50);
  const allowed = new Set(await employeesWithPermission("exports.create"));
  if (wanted.some((id) => !allowed.has(id))) throw new DomainError("Only active people who can export documents can issue signed copies.");
  const d = await requireDraft();
  await db.update(brandKits).set({ signedCopyIssuerIds: wanted }).where(and(eq(brandKits.id, d.id), isNull(brandKits.publishedAt)));
  await audit(actor, "brandkit.draft.signers", { type: "brand_kit", id: d.id }, { from: d.signedCopyIssuerIds, to: wanted }, { sensitive: true });
}

export async function updateDraftLegal(actor: Actor, input: KitLegalInput): Promise<void> {
  authorize(actor, "brandkit.manage");
  assertWritable(actor);
  const data = kitLegalSchema.parse(input);
  const d = await requireDraft();
  await db.update(brandKits).set(data).where(and(eq(brandKits.id, d.id), isNull(brandKits.publishedAt)));
  await audit(actor, "brandkit.draft.legal", { type: "brand_kit", id: d.id }, { sections: data.legalSections.length, reviewPending: data.legalReviewPending });
}

/** Upload (or replace) an image asset in the draft. PNG/JPEG only (DOCX cannot embed SVG/WebP). */
export async function uploadDraftAsset(actor: Actor, slot: AssetSlot, file: { filename: string; body: Buffer }): Promise<{ fileId: string }> {
  authorize(actor, "brandkit.manage");
  assertWritable(actor);
  if (!ASSET_SLOTS.includes(slot)) throw new DomainError("Unknown asset.");
  const d = await requireDraft();
  const stored = await storeFile(actor, {
    ownerKind: BRANDKIT_ASSET_KINDS[slot],
    ownerId: d.id,
    filename: file.filename,
    body: file.body,
    allowedTypes: RASTER_TYPES,
    maxBytes: MAX_ASSET_BYTES,
    immutable: true,
  });
  await db.update(brandKits).set({ [SLOT_COLUMN[slot]]: stored.id }).where(and(eq(brandKits.id, d.id), isNull(brandKits.publishedAt)));
  await audit(actor, "brandkit.draft.asset", { type: "brand_kit", id: d.id }, { slot, fileId: stored.id }, { sensitive: slot === "signature" || slot === "seal" });
  return { fileId: stored.id };
}

export async function removeDraftAsset(actor: Actor, slot: AssetSlot): Promise<void> {
  authorize(actor, "brandkit.manage");
  assertWritable(actor);
  const d = await requireDraft();
  if (slot === "logo") throw new DomainError("The logo is required. Upload a replacement instead.");
  await db.update(brandKits).set({ [SLOT_COLUMN[slot]]: null }).where(and(eq(brandKits.id, d.id), isNull(brandKits.publishedAt)));
  await audit(actor, "brandkit.draft.asset.remove", { type: "brand_kit", id: d.id }, { slot });
}

/** Publish the draft: it becomes the active kit and can never change again. */
export async function publishDraft(actor: Actor, input: { changeNote: string }): Promise<{ version: number }> {
  authorize(actor, "brandkit.manage");
  assertWritable(actor);
  const changeNote = input.changeNote.trim().slice(0, 500);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('brandkit.draft'))`);
    const d = await requireDraft(tx);
    const problems = kitProblems({ ...d, hasLogo: Boolean(d.logoFileId) });
    const legal = await signatoryLegalNameProblem(d.signatoryName, tx);
    if (legal) problems.push(legal);
    if (problems.length) throw new DomainError(problems.join(" "));
    const active = await activeKitRow(tx);
    if (!changeNote && active) throw new DomainError("Describe what changed in this version.");
    const updated = await tx
      .update(brandKits)
      .set({ publishedAt: new Date(), publishedBy: actor.employeeId, changeNote: changeNote || "Initial brand and legal kit." })
      .where(and(eq(brandKits.id, d.id), isNull(brandKits.publishedAt)))
      .returning({ version: brandKits.version });
    if (updated.length === 0) throw new ConflictError("This draft was already published.");
    await audit(actor, "brandkit.publish", { type: "brand_kit", id: d.id }, { version: d.version, previous: active?.version ?? null }, { tx, sensitive: true });
    return { version: d.version };
  });
}

export async function discardDraft(actor: Actor): Promise<void> {
  authorize(actor, "brandkit.manage");
  assertWritable(actor);
  const d = await requireDraft();
  await db.delete(brandKits).where(and(eq(brandKits.id, d.id), isNull(brandKits.publishedAt)));
  await audit(actor, "brandkit.draft.discard", { type: "brand_kit", id: d.id }, { version: d.version });
}

// ================================================================== snapshots for renderers (server/worker)

export interface RasterAsset {
  data: Uint8Array;
  type: "png" | "jpg";
  dataUrl: string;
}

export interface KitSnapshot {
  row: BrandKitRow;
  logo: RasterAsset | null;
  letterhead: RasterAsset | null;
  seal: RasterAsset | null;
  signature: RasterAsset | null;
  /** True when the logo is the default product mark (the PDF can then use the vector night/paper variants). */
  logoIsBrandDefault: boolean;
}

let brandDefaultLogoSha: Promise<string | null> | null = null;
function defaultLogoSha(): Promise<string | null> {
  brandDefaultLogoSha ??= readFile(path.join(process.cwd(), "public", "brand", "logo-horizontal-light.png"))
    .then((b) => createHash("sha256").update(b).digest("hex"))
    .catch(() => null);
  return brandDefaultLogoSha;
}

async function raster(fileId: string | null): Promise<{ asset: RasterAsset; sha256: string } | null> {
  const f = await readFileBytes(fileId);
  if (!f) return null;
  const type = f.contentType === "image/png" ? "png" : f.contentType === "image/jpeg" ? "jpg" : null;
  if (!type) return null;
  return { asset: { data: new Uint8Array(f.bytes), type, dataUrl: `data:${f.contentType};base64,${f.bytes.toString("base64")}` }, sha256: f.sha256 };
}

/**
 * Load a pinned kit version with its image bytes for a renderer. Callers (the export
 * worker, the share-link creator) have already authorized the actor for the document.
 */
export async function kitSnapshot(kitId: string): Promise<KitSnapshot> {
  const row = await kitRowById(kitId);
  if (!row || !row.publishedAt) throw new NotFoundError("Brand kit version not found.");
  const [logo, letterhead, seal, signature] = await Promise.all([raster(row.logoFileId), raster(row.letterheadFileId), raster(row.sealFileId), raster(row.signatureFileId)]);
  const def = await defaultLogoSha();
  return {
    row,
    logo: logo?.asset ?? null,
    letterhead: letterhead?.asset ?? null,
    seal: seal?.asset ?? null,
    signature: signature?.asset ?? null,
    logoIsBrandDefault: Boolean(logo && def && logo.sha256 === def),
  };
}
