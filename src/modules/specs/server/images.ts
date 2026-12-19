import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DbOrTx } from "@/platform/db/client";
import { files } from "@/platform/storage/schema";
import { specDocuments } from "../schema";

/** Owner kind of images uploaded for spec blocks (`uploadImage`). */
export const SPEC_IMAGE_OWNER_KIND = "spec_image";

export interface SpecImageOwner {
  fileId: string;
  /** The spec document the image was uploaded for. */
  documentId: string;
  projectId: string;
}

/**
 * Of `fileIds`, the ones that are live spec images (owner kind `spec_image`, not deleted)
 * uploaded for a document of `projectId`, with their owning document. Anything else (a brand
 * kit seal or signature, a payroll asset, an HR document, another project's image) is absent
 * from the result. Used when a draft is saved and again by every consumer that serves image
 * bytes (exports, public share links), so a block can never point at a file outside its
 * project's spec images.
 */
export async function specImagesOfProject(conn: DbOrTx, projectId: string, fileIds: readonly string[]): Promise<Map<string, SpecImageOwner>> {
  const ids = [...new Set(fileIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const rows = await conn
    .select({ fileId: files.id, documentId: specDocuments.id, projectId: specDocuments.projectId })
    .from(files)
    .innerJoin(specDocuments, sql`${specDocuments.id}::text = ${files.ownerId}`)
    .where(and(inArray(files.id, ids), eq(files.ownerKind, SPEC_IMAGE_OWNER_KIND), isNull(files.deletedAt), eq(specDocuments.projectId, projectId)));
  return new Map(rows.map((r) => [r.fileId, r]));
}

/** Does `fileId` exist at all (deleted or not)? Distinguishes a stale reference from a foreign one. */
export async function existingFileIds(conn: DbOrTx, fileIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(fileIds.filter(Boolean))];
  if (ids.length === 0) return new Set();
  const rows = await conn.select({ id: files.id, deletedAt: files.deletedAt, ownerKind: files.ownerKind }).from(files).where(inArray(files.id, ids));
  return new Set(rows.filter((r) => !(r.deletedAt && r.ownerKind === SPEC_IMAGE_OWNER_KIND)).map((r) => r.id));
}

