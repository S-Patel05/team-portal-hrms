import { z } from "zod";
import { defineRoute } from "@/platform/http/route";
import { buildFinanceExport } from "@/modules/finance/service";

/**
 * GET /api/finance/export?dataset=payroll|disbursements|expenses&format=csv|xlsx&from=YYYY-MM-DD&to=YYYY-MM-DD
 * finance.view only; audited in the service; formula-injection safe; never includes bank details (FIN-05).
 */
export const GET = defineRoute({
  name: "finance.export",
  permission: "finance.view",
  query: z.object({
    dataset: z.enum(["payroll", "disbursements", "expenses"]),
    format: z.enum(["csv", "xlsx"]).default("csv"),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  handler: async ({ actor, query }) => {
    const file = await buildFinanceExport(actor, query);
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
