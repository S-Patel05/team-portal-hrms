import "server-only";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can } from "@/platform/authz/policy";
import { DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { createFileUrl, deleteFile, storeFile } from "@/platform/storage";
import { files } from "@/platform/storage/schema";
import type { Actor } from "@/platform/authz/actor";
import { employeeAssets, employeeDocuments, employees } from "../schema";
import { DOCUMENT_KINDS, DOCUMENT_KIND_LABELS } from "../fields";

// ------------------------------------------------------------------ documents (ORG-07)

export const documentMetaSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  title: z.string().trim().min(2, "Give the document a title").max(120),
  note: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  expiresOn: z
    .union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
});

function canSeeDocuments(actor: Actor, employeeId: string) {
  return employeeId === actor.employeeId || can(actor, "people.manage");
}

export async function listDocuments(actor: Actor, employeeId: string) {
  if (!canSeeDocuments(actor, employeeId)) throw new ForbiddenError("Only the employee and the People team can see these documents.");
  return db
    .select({
      id: employeeDocuments.id,
      kind: employeeDocuments.kind,
      title: employeeDocuments.title,
      note: employeeDocuments.note,
      expiresOn: employeeDocuments.expiresOn,
      createdAt: employeeDocuments.createdAt,
      filename: files.filename,
      sizeBytes: files.sizeBytes,
      contentType: files.contentType,
      uploadedByName: sql<string | null>`(select display_name from employees u where u.id = ${employeeDocuments.uploadedBy})`,
    })
    .from(employeeDocuments)
    .innerJoin(files, eq(files.id, employeeDocuments.fileId))
    .where(and(eq(employeeDocuments.employeeId, employeeId), isNull(employeeDocuments.removedAt), isNull(files.deletedAt)))
    .orderBy(desc(employeeDocuments.createdAt));
}

export async function uploadDocument(actor: Actor, employeeId: string, meta: z.input<typeof documentMetaSchema>, file: { filename: string; body: Buffer }) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const input = documentMetaSchema.parse(meta);
  return db.transaction(async (tx) => {
    const [emp] = await tx.select({ id: employees.id, name: employees.displayName, status: employees.status }).from(employees).where(eq(employees.id, employeeId));
    if (!emp) throw new NotFoundError("Employee not found.");
    const stored = await storeFile(actor, { ownerKind: "employee.document", ownerId: emp.id, filename: file.filename, body: file.body, maxBytes: 15 * 1024 * 1024, tx });
    const [row] = await tx
      .insert(employeeDocuments)
      .values({ employeeId: emp.id, fileId: stored.id, kind: input.kind, title: input.title, note: input.note ?? null, expiresOn: input.expiresOn ?? null, uploadedBy: actor.employeeId })
      .returning();
    await audit(actor, "employee.document.add", { type: "employee", id: emp.id }, { documentId: row.id, kind: input.kind, fileId: stored.id }, { tx, sensitive: true });
    if (emp.status === "active") {
      await notify(
        {
          to: [emp.id],
          type: "org.document.added",
          title: `${DOCUMENT_KIND_LABELS[input.kind]} added to your profile`,
          body: input.title,
          href: "/profile?tab=documents",
          actorId: actor.employeeId,
        },
        tx,
      );
    }
    return { id: row.id };
  });
}

export async function removeDocument(actor: Actor, documentId: string) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [doc] = await tx.select().from(employeeDocuments).where(eq(employeeDocuments.id, documentId)).for("update");
    if (!doc || doc.removedAt) throw new NotFoundError("Document not found.");
    await tx.update(employeeDocuments).set({ removedAt: new Date(), removedBy: actor.employeeId }).where(eq(employeeDocuments.id, doc.id));
    await deleteFile(actor, doc.fileId, tx);
    await audit(actor, "employee.document.remove", { type: "employee", id: doc.employeeId }, { documentId: doc.id }, { tx, sensitive: true });
  });
}

/** Mint a 60-second download link on click (never at render time, PITFALLS B2). */
export async function documentDownloadUrl(actor: Actor, documentId: string) {
  const [doc] = await db.select().from(employeeDocuments).where(eq(employeeDocuments.id, documentId));
  if (!doc || doc.removedAt) throw new NotFoundError("Document not found.");
  if (!canSeeDocuments(actor, doc.employeeId)) {
    await audit(actor, "employee.document.url", { type: "employee", id: doc.employeeId }, { documentId }, { outcome: "denied" });
    throw new ForbiddenError("You cannot open this document.");
  }
  return createFileUrl(actor, doc.fileId, { ttlSeconds: 60 });
}

// ------------------------------------------------------------------ assets (ORG-08)

export const assetSchema = z.object({
  name: z.string().trim().min(2, "Name the asset").max(80),
  assetTag: z
    .string()
    .trim()
    .max(40)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  serialNumber: z
    .string()
    .trim()
    .max(60)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  issuedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the issue date"),
});

export async function listAssets(actor: Actor, employeeId: string) {
  if (!canSeeDocuments(actor, employeeId)) throw new ForbiddenError();
  return db.select().from(employeeAssets).where(eq(employeeAssets.employeeId, employeeId)).orderBy(asc(employeeAssets.returnedOn), desc(employeeAssets.issuedOn));
}

export async function issueAsset(actor: Actor, employeeId: string, raw: z.input<typeof assetSchema>) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const input = assetSchema.parse(raw);
  return db.transaction(async (tx) => {
    const [emp] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, employeeId));
    if (!emp) throw new NotFoundError("Employee not found.");
    const [row] = await tx
      .insert(employeeAssets)
      .values({ employeeId, name: input.name, assetTag: input.assetTag ?? null, serialNumber: input.serialNumber ?? null, issuedOn: input.issuedOn, issuedBy: actor.employeeId })
      .returning();
    await audit(actor, "employee.asset.issue", { type: "employee", id: employeeId }, { assetId: row.id }, { tx });
    return row;
  });
}

export async function returnAsset(actor: Actor, assetId: string, input: { returnedOn: string; condition?: string | null }) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.returnedOn)) throw new DomainError("Pick the return date.");
  await db.transaction(async (tx) => {
    const [a] = await tx.select().from(employeeAssets).where(eq(employeeAssets.id, assetId));
    if (!a) throw new NotFoundError();
    if (a.returnedOn) return;
    await tx.update(employeeAssets).set({ returnedOn: input.returnedOn, condition: input.condition?.trim() || null }).where(eq(employeeAssets.id, assetId));
    await audit(actor, "employee.asset.return", { type: "employee", id: a.employeeId }, { assetId }, { tx });
  });
}
