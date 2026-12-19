import { readFile } from "node:fs/promises";
import path from "node:path";
import { defineRoute } from "@/platform/http/route";
import { NotFoundError } from "@/platform/errors";
import { extensionZipPath } from "@/modules/settings/launch/facts";

/**
 * GET /api/setup/extension — the Chrome extension zip this server was built with (`pnpm ext:build`,
 * `extension/.output/portal-chrome-<version>.zip`), for "Load unpacked" or for uploading to the
 * Chrome Web Store. Any signed-in person; the zip holds no secrets. 404 when the server has none.
 */
export const GET = defineRoute({
  name: "extension.download",
  handler: async () => {
    const file = extensionZipPath();
    if (!file) throw new NotFoundError("The Chrome extension is not built on this server yet. Ask your admin.");
    const body = await readFile(file);
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${path.basename(file)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
});
