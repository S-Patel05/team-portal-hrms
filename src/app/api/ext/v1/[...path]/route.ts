import { handleExtRequest } from "@/modules/ext-api/router";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * the Chrome extension API, version 1 (EXT-01..10). Every method goes to one router driven by the
 * contract in src/contracts/ext.ts: bearer tokens only (cookies are never read), CORS for the
 * configured extension ids only, zod-validated requests and allowlisted responses.
 */
type Ctx = { params: Promise<{ path?: string[] }> };

async function handle(request: Request, ctx: Ctx): Promise<Response> {
  const { path } = await ctx.params;
  return handleExtRequest(request, path ?? []);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
export const OPTIONS = handle;
