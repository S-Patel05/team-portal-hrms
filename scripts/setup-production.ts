/**
 * `pnpm db:setup:production [--force-reset]` — set up a clean production database: all the
 * configuration a working company needs, the organisation and its first accounts (the Owner
 * and any further Super Admins) from the SETUP_* variables, and nothing else. Run it once after
 * `pnpm db:migrate`; running it again with the same variables changes nothing. See README
 * "Production setup" for the variables.
 *
 * Refuses when a SETUP_* variable is missing or invalid (naming each one), and when the
 * database holds demo data or anyone besides the configured accounts, unless `--force-reset`
 * is passed (which still deletes nothing: reset the database yourself). Never sends email and
 * writes no notifications or audit entries.
 */
import { db, closeDb } from "../src/platform/db/client";
import { ProductionSetupConfigError, ProductionSetupRefused, parseProductionSetupEnv, productionOwnerEmail, setupProduction } from "../src/platform/seed/production";

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--force-reset");
  if (unknown.length) {
    console.log(`unknown argument(s): ${unknown.join(" ")}\nusage: pnpm db:setup:production [--force-reset]`);
    process.exitCode = 1;
    return;
  }
  const plan = parseProductionSetupEnv(process.env);
  console.log(`Setting up the production database for ${plan.org.name} (${plan.org.domain})…`);
  const res = await setupProduction(db, { plan, forceReset: args.includes("--force-reset"), log: (m) => console.log(`  ${m}`) });
  for (const p of res.people) console.log(`  ${p.code} ${p.email}: ${p.created ? "created" : "already present"}`);
  for (const w of res.warnings) console.log(`  warning: ${w}`);
  console.log(`Production setup complete. Sign in with Google as ${productionOwnerEmail(plan)} (the Owner) first.`);
}

main()
  .catch((err: unknown) => {
    if (err instanceof ProductionSetupRefused || err instanceof ProductionSetupConfigError) console.log(err.message);
    else console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
