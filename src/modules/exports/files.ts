import type { FileAccessPolicy } from "@/platform/storage/types";

export const EXPORT_ARTIFACT_KIND = "exports.artifact";

/**
 * Export artifacts (owner id = artifact id). Checked against the CONCRETE artifact: the
 * actor must hold exports.create, be able to read the project, and hold the audience's
 * permission (manager → pricing.view; client_priced → pricing.view or
 * pricing.share_external). Every download is audited. Service imported lazily (registry cycle).
 */
export const fileAccessPolicies: FileAccessPolicy[] = [
  {
    ownerKind: EXPORT_ARTIFACT_KIND,
    auditDownloads: true,
    async canRead(actor, file) {
      if (!file.ownerId) return false;
      const { canReadArtifact } = await import("./service");
      return canReadArtifact(actor, file.ownerId, file.id);
    },
  },
];
