import { NextResponse } from "next/server";
import { z } from "zod";
import { defineRoute } from "@/platform/http/route";
import { DomainError } from "@/platform/errors";
import { fileFromFormData } from "@/platform/storage";
import { uploadAttachment } from "@/modules/chat/service";

export const dynamic = "force-dynamic";

/**
 * Chat attachment upload (CHAT-06): multipart `file` + `channelId`. Stored privately through
 * the storage port (bytes sniffed, type allow-listed, 15 MB cap) as an unsent upload that only
 * its uploader can read until a message in that channel references it. Same-origin only.
 */
export const POST = defineRoute({
  name: "chat.attachment.upload",
  async handler({ actor, request }) {
    const form = await request.formData();
    const channelId = z.string().uuid().parse(form.get("channelId"));
    const file = await fileFromFormData(form, "file");
    if (!file) throw new DomainError("Choose a file to attach.");
    const attachment = await uploadAttachment(actor, channelId, file);
    return NextResponse.json({ attachment }, { headers: { "Cache-Control": "no-store" } });
  },
});
