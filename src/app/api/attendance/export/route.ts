import { z } from "zod";
import { defineRoute } from "@/platform/http/route";
import { exportTeamTimesheetCsv } from "@/modules/attendance/service";

export const dynamic = "force-dynamic";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Team timesheet CSV (ATT-06). Scope and audit are enforced in the service. */
export const GET = defineRoute({
  name: "attendance.timesheet.export",
  permission: "attendance.team.read",
  query: z.object({
    from: isoDate,
    to: isoDate,
    team: z.string().uuid().optional(),
    detail: z.enum(["0", "1"]).optional(),
  }),
  async handler({ actor, query }) {
    const out = await exportTeamTimesheetCsv(actor, { from: query.from, to: query.to, teamId: query.team ?? null, detail: query.detail === "1" });
    // UTF-8 BOM so Excel opens names like "Ines Adeyemi" and en dashes correctly.
    return new Response(`\uFEFF${out.csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${out.filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
