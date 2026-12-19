/**
 * `pnpm owner:record <work email>` — server-side recovery when no Owner is recorded
 * (BUILD-CONTRACT §10). Records that active Super Admin as the Owner. Refuses when an Owner
 * already exists: from then on only the Owner transfers ownership, from the Access page.
 * Ownership is never claimable from inside the app.
 */
import { closeDb } from "@/platform/db/client";
import { recordOwnerFromCli } from "@/platform/authz/owner";

async function main() {
  const email = process.argv[2];
  if (!email || !email.includes("@")) {
    console.log("usage: pnpm owner:record <work email of an active Super Admin>");
    process.exitCode = 1;
    return;
  }
  const res = await recordOwnerFromCli(email);
  console.log(`Owner recorded: ${res.code}`);
}

main()
  .catch((err: unknown) => {
    console.log(`failed: ${err instanceof Error ? err.message : "unexpected error"}`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
