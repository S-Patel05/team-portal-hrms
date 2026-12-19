import { z } from "zod";
import { defineRoute } from "@/platform/http/route";
import { buildLedgerExport, LEDGER_DATASETS } from "@/modules/finance/reports";

/**
 * GET /api/finance/reports/export?dataset=transactions|cashflow|pnl|invoices|clients&format=csv|xlsx&from=&to=
 * finance.view (Super Admins only, FINX-01); audited; formula-injection safe; no bank numbers (FINX-09).
 */
export const GET = defineRoute({
  name: "finance.reports.export",
  permission: "finance.view",
  query: z.object({
    dataset: z.enum(LEDGER_DATASETS),
    format: z.enum(["csv", "xlsx"]).default("csv"),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  handler: async ({ actor, query }) => {
    const file = await buildLedgerExport(actor, query);
    return new Response(new Uint8Array(file.body), {
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
