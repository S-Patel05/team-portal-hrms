import { z } from "zod";
import { defineRoute } from "@/platform/http/route";
import { loadCompanySettings } from "@/modules/settings/service";
import { ROSTER_COLUMNS, rosterExampleRow, rosterTemplateCsv } from "@/modules/org/roster";

/**
 * GET /api/setup/roster-template?format=csv|xlsx — the roster import template (people.manage). The
 * sheet people fill in has the headings only; the Excel file shows one example person on a second
 * "Example" sheet, which the import never reads (it reads the first sheet). Every cell is plain text.
 */
export const GET = defineRoute({
  name: "people.roster.template",
  permission: "people.manage",
  query: z.object({ format: z.enum(["csv", "xlsx"]).default("csv") }),
  handler: async ({ query }) => {
    const { workspaceDomain } = await loadCompanySettings();
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (query.format === "csv") {
      return new Response(`\uFEFF${rosterTemplateCsv()}`, {
        headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="roster-template.csv"' },
      });
    }
    const { default: writeXlsxFile } = await import("write-excel-file/node");
    const head = ROSTER_COLUMNS.map((c) => ({ value: c.header, type: String, fontWeight: "bold" as const }));
    const columns = ROSTER_COLUMNS.map((c) => ({ width: Math.max(14, c.header.length + 4) }));
    const example = rosterExampleRow(workspaceDomain).map((v) => (v ? { value: v, type: String } : null));
    const help = ROSTER_COLUMNS.map((c) => (c.help ? { value: c.help, type: String } : null));
    const body = await writeXlsxFile([
      { data: [head], sheet: "Roster", columns, stickyRowsCount: 1 },
      { data: [head, example, help], sheet: "Example", columns, stickyRowsCount: 1 },
    ]).toBuffer();
    return new Response(new Uint8Array(body), {
      headers: {
        ...headers,
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="roster-template.xlsx"',
      },
    });
  },
});
