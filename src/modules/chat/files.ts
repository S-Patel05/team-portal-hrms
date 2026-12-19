import type { FileAccessPolicy } from "@/platform/storage/types";
import { CHAT_ATTACHMENT_KIND } from "./constants";

/**
 * Chat attachments (CHAT-06): readable by whoever can read the file's conversation, while the
 * message it belongs to still exists (or by its uploader before it is sent). Images may be
 * shown inline. The service is imported lazily (storage ↔ chat import cycle).
 */
export const fileAccessPolicies: FileAccessPolicy[] = [
  {
    ownerKind: CHAT_ATTACHMENT_KIND,
    allowInline: true,
    async canRead(actor, file) {
      const { canReadAttachment } = await import("./service");
      return canReadAttachment(actor, file);
    },
  },
];
