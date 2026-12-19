import { NextResponse } from "next/server";
import { z } from "zod";
import { defineRoute } from "@/platform/http/route";
import { saveDraft } from "@/modules/specs/service";

/**
 * Draft autosave (SPEC-04). A route handler rather than a server action so large specs are
 * not capped by the server-action body limit. Same checklist as actions: session → actor,
 * same-origin check, read-only refusal, zod body; the service enforces editor rights, the
 * draft lock, optimistic `rev` and server-side key allocation.
 */
export const PUT = defineRoute<z.ZodType<undefined>, z.ZodObject<{ rev: z.ZodNumber; blocks: z.ZodArray<z.ZodUnknown> }>, { docId: string }>({
  name: "specs.draft.save",
  permission: "specs.edit",
  body: z.object({ rev: z.number().int().positive(), blocks: z.array(z.unknown()).max(5000) }),
  handler: async ({ actor, body, params }) => {
    if (!z.string().uuid().safeParse(params.docId).success) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
    const result = await saveDraft(actor, params.docId, body);
    return NextResponse.json({ data: result }, { headers: { "Cache-Control": "no-store" } });
  },
});
