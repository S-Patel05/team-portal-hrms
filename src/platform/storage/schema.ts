import { bigint, index, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz } from "../db/columns";

/**
 * Private files. Object keys are random (never contain names, ids, or months). Every
 * download goes through `/api/files/[id]` which asks the owning module's access policy
 * (`src/modules/<m>/files.ts`).
 */
export const files = pgTable(
  "files",
  {
    id: pk(),
    /** Access-policy key, e.g. "employee.document", "employee.photo", "payroll.proof". */
    ownerKind: text("owner_kind").notNull(),
    ownerId: text("owner_id"),
    storageKey: text("storage_key").notNull().unique(),
    driver: text("driver").notNull(),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    uploadedBy: uuid("uploaded_by"),
    /** Immutable evidence (proofs, published slips) can never be deleted. */
    immutable: text("immutable").$type<"yes" | "no">().notNull().default("no"),
    createdAt: createdAt(),
    deletedAt: tstz("deleted_at"),
  },
  (t) => [index("files_owner_idx").on(t.ownerKind, t.ownerId)],
);
