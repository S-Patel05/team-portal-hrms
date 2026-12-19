import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, type DbOrTx } from "../db/client";
import { env } from "../env";
import { audit } from "../audit";
import { DomainError, ForbiddenError, NotFoundError } from "../errors";
import type { Actor } from "../authz/actor";
import { files } from "./schema";
import { storageDriver } from "./drivers";
import { resolveContentType, DOCUMENT_TYPES, IMAGE_TYPES } from "./sniff";
import { getFilePolicy } from "./registry";
import type { FileRow } from "./types";

export { IMAGE_TYPES, DOCUMENT_TYPES };
export type { FileRow, FileAccessPolicy } from "./types";

export interface StoreFileInput {
  ownerKind: string;
  ownerId?: string | null;
  filename: string;
  body: Buffer;
  /** Allowed sniffed content types (default: DOCUMENT_TYPES). */
  allowedTypes?: string[];
  maxBytes?: number;
  /** Proofs, published slips: can never be deleted. */
  immutable?: boolean;
  tx?: DbOrTx;
}

function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  return base.replace(/[^\w.\- ()]+/g, "_").slice(0, 180) || "file";
}

/** Validate, store privately under a random key, and record the file row. */
export async function storeFile(actor: Actor | null, input: StoreFileInput): Promise<FileRow> {
  getFilePolicy(input.ownerKind); // must be registered
  const max = input.maxBytes ?? 25 * 1024 * 1024;
  if (input.body.length === 0) throw new DomainError("The file is empty.");
  if (input.body.length > max) throw new DomainError(`The file is larger than ${Math.round(max / 1024 / 1024)} MB.`);
  const filename = sanitizeFilename(input.filename);
  const contentType = resolveContentType(input.body, filename);
  const allowed = input.allowedTypes ?? DOCUMENT_TYPES;
  if (!contentType || !allowed.includes(contentType)) throw new DomainError("This file type is not allowed.");
  const key = `${new Date().getUTCFullYear()}/${randomBytes(16).toString("hex")}`;
  const driver = storageDriver();
  await driver.put(key, input.body, { contentType });
  const conn = input.tx ?? db;
  const [row] = await conn
    .insert(files)
    .values({
      ownerKind: input.ownerKind,
      ownerId: input.ownerId ?? null,
      storageKey: key,
      driver: driver.name,
      filename,
      contentType,
      sizeBytes: input.body.length,
      sha256: createHash("sha256").update(input.body).digest("hex"),
      uploadedBy: actor?.kind === "user" ? actor.employeeId : null,
      immutable: input.immutable ? "yes" : "no",
    })
    .returning();
  return row;
}

/** Read `File` objects out of a FormData (server actions). */
export async function fileFromFormData(formData: FormData, field = "file"): Promise<{ filename: string; body: Buffer } | null> {
  const value = formData.get(field);
  if (!value || typeof value === "string") return null;
  const f = value as File;
  if (f.size === 0) return null;
  return { filename: f.name, body: Buffer.from(await f.arrayBuffer()) };
}

export async function getFileRow(fileId: string): Promise<(FileRow & { storageKey: string; deletedAt: Date | null; sha256: string }) | null> {
  const [row] = await db.select().from(files).where(eq(files.id, fileId)).limit(1);
  return row ?? null;
}

/** Policy check for a concrete file. */
export async function canReadFile(actor: Actor, file: FileRow): Promise<boolean> {
  const policy = getFilePolicy(file.ownerKind);
  return Boolean(await policy.canRead(actor, file));
}

// ------------------------------------------------------------------ signed URLs

function signingKey() {
  return createHmac("sha256", env().BETTER_AUTH_SECRET).update("kw-file-url-v1").digest();
}

function signature(fileId: string, employeeId: string, exp: number, disposition: string) {
  return createHmac("sha256", signingKey()).update(`${fileId}|${employeeId}|${exp}|${disposition}`).digest("base64url");
}

/**
 * Mint a short-lived download URL (default 60 s) bound to this actor. Mint it on click
 * (server action), never during page render, and never pass it as a prop (PITFALLS B2).
 */
export async function createFileUrl(actor: Actor, fileId: string, opts: { inline?: boolean; ttlSeconds?: number } = {}): Promise<string> {
  const file = await getFileRow(fileId);
  if (!file || file.deletedAt) throw new NotFoundError("File not found.");
  if (!(await canReadFile(actor, file))) throw new ForbiddenError("You cannot access this file.");
  const policy = getFilePolicy(file.ownerKind);
  const disposition = opts.inline && policy.allowInline && IMAGE_TYPES.includes(file.contentType) ? "inline" : "attachment";
  const exp = Math.floor(Date.now() / 1000) + Math.min(opts.ttlSeconds ?? 60, 600);
  const sig = signature(file.id, actor.employeeId, exp, disposition);
  return `/api/files/${file.id}?exp=${exp}&d=${disposition}&sig=${sig}`;
}

export function verifyFileSignature(fileId: string, employeeId: string, exp: number, disposition: string, sig: string): boolean {
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(signature(fileId, employeeId, exp, disposition));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Stream a file to an authorized actor (policy re-checked; audited if the policy says so). */
export async function openFileForActor(actor: Actor, fileId: string) {
  const file = await getFileRow(fileId);
  if (!file || file.deletedAt) throw new NotFoundError("File not found.");
  const policy = getFilePolicy(file.ownerKind);
  if (!(await policy.canRead(actor, file))) {
    await audit(actor, "file.download", { type: "file", id: file.id }, { ownerKind: file.ownerKind }, { outcome: "denied" });
    throw new ForbiddenError("You cannot access this file.");
  }
  if (policy.auditDownloads) {
    await audit(actor, "file.download", { type: "file", id: file.id }, { ownerKind: file.ownerKind, ownerId: file.ownerId }, { sensitive: true });
  }
  const obj = await storageDriver().get(file.storageKey);
  return { file, policy, ...obj };
}

/** Soft-delete (immutable files refuse). */
export async function deleteFile(actor: Actor, fileId: string, conn: DbOrTx = db) {
  const file = await getFileRow(fileId);
  if (!file) throw new NotFoundError();
  if (file.immutable === "yes") throw new DomainError("This file is evidence and cannot be deleted.");
  await conn.update(files).set({ deletedAt: new Date() }).where(eq(files.id, fileId));
  await audit(actor, "file.delete", { type: "file", id: fileId }, { ownerKind: file.ownerKind });
}
