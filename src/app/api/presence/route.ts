import { NextResponse } from "next/server";
import { z } from "zod";
import { defineRoute } from "@/platform/http/route";
import { getPresenceMap, toPresenceDTO } from "@/modules/presence/service";

export const dynamic = "force-dynamic";

/**
 * Effective presence for up to 200 employees (PRES-04). Used by the client presence
 * store after realtime `presence.changed` events. `ids` omitted = the caller only.
 */
export const GET = defineRoute({
  name: "presence.list",
  permission: ["presence.self", "people.read"],
  query: z.object({
    ids: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(",").filter(Boolean) : []))
      .pipe(z.array(z.string().uuid()).max(200)),
  }),
  async handler({ actor, query }) {
    const ids = query.ids.length ? query.ids : [actor.employeeId];
    const map = await getPresenceMap(actor, ids);
    return NextResponse.json({ presence: [...map.values()].map(toPresenceDTO) }, { headers: { "Cache-Control": "private, no-store" } });
  },
});
