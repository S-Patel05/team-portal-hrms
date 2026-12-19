import type { Readable } from "node:stream";
import type { Actor } from "../authz/actor";

export interface StoredObject {
  body: Readable;
  size: number;
}

/** Storage port: local filesystem in dev, S3-compatible (MinIO/R2) in prod. Private only. */
export interface StorageDriver {
  readonly name: "local" | "s3";
  put(key: string, body: Buffer, opts: { contentType: string }): Promise<void>;
  get(key: string): Promise<StoredObject>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

export interface FileRow {
  id: string;
  ownerKind: string;
  ownerId: string | null;
  filename: string;
  contentType: string;
  sizeBytes: number;
  uploadedBy: string | null;
  immutable: "yes" | "no";
  createdAt: Date;
}

/**
 * Per-owner-kind access policy, exported by modules from `src/modules/<m>/files.ts`
 * (`fileAccessPolicies: FileAccessPolicy[]`). `canRead` must check the CONCRETE resource
 * (e.g. this slip belongs to this employee and is published), not just a role.
 */
export interface FileAccessPolicy {
  ownerKind: string;
  canRead: (actor: Actor, file: FileRow) => Promise<boolean> | boolean;
  /** Allow `Content-Disposition: inline` (images only, e.g. avatars, logos). */
  allowInline?: boolean;
  /** Audit every download (proofs, slips, IDs, contracts). */
  auditDownloads?: boolean;
}
