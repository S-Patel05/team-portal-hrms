import type { FileAccessPolicy } from "@/platform/storage/types";
import { assertProjectAccess } from "@/modules/clients/service";

/**
 * Module "engine" private-file access policies. Source files belong to a project
 * (`ownerId` = project id): readable only by people who can read that project, and every
 * download is audited (client material). Owner: ENGINE.
 */
export const fileAccessPolicies: FileAccessPolicy[] = [
  {
    ownerKind: "engine.source",
    auditDownloads: true,
    async canRead(actor, file) {
      if (!file.ownerId) return false;
      try {
        await assertProjectAccess(actor, file.ownerId, "read");
        return true;
      } catch {
        return false;
      }
    },
  },
];
