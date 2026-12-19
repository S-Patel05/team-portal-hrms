/**
 * `pnpm db:seed` — Foundation base seed, then every module seed in a fixed order. Idempotent.
 * Never sends email (see src/platform/seed/run.ts).
 */
import { db, closeDb } from "../src/platform/db/client";
import { runSeeds, seedContext } from "../src/platform/seed/run";

async function main() {
  await runSeeds(
    seedContext(db, (m) => console.log(`  ${m}`)),
    (m) => console.log(m),
  );
  console.log("Seed complete.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
