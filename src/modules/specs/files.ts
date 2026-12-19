import type { FileAccessPolicy } from "@/platform/storage/types";

/**
 * Module "specs" private-file access policies (per owner kind). Owner: SPECS.
 * Spec images are readable by anyone who can read the owning document (checked against
 * the concrete document, not just a role). Service imported lazily (registry cycle).
 */
export const fileAccessPolicies: FileAccessPolicy[] = [
  {
    ownerKind: "spec_image",
    allowInline: true,
    async canRead(actor, file) {
      if (!file.ownerId) return false;
      const { canReadDocument } = await import("./service");
      return canReadDocument(actor, file.ownerId);
    },
  },
];
