/**
 * `pnpm db:roles`: create/refresh the app and pricing database roles and their grants
 * (PROP-04 role split; see src/platform/db/roles.ts). Run as the database OWNER after
 * `pnpm db:migrate` (the compose migrate job does both). Idempotent.
 *
 *   APP_DB_PASSWORD / PRICING_DB_PASSWORD   required, 16+ characters
 *   APP_DB_ROLE / PRICING_DB_ROLE           optional (default app_rw / pricing_rw)
 *
 * Then point DATABASE_URL at the app role and PRICING_DATABASE_URL at the pricing role.
 * Verifies the split afterwards and exits non-zero if the app role can use `pricing`.
 */
import { Client } from "pg";
import { dbUrl } from "./_db";
import { DEFAULT_ROLES, roleStatements } from "../src/platform/db/roles";

export async function applyRoles(connectionString: string, opts: { app: string; pricing: string; appPassword: string; pricingPassword: string }) {
  for (const [name, pw] of [
    ["APP_DB_PASSWORD", opts.appPassword],
    ["PRICING_DB_PASSWORD", opts.pricingPassword],
  ] as const) {
    if (!pw || pw.length < 16) throw new Error(`${name} must be set to at least 16 characters.`);
  }
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query("BEGIN");
    for (const s of roleStatements({ app: opts.app, pricing: opts.pricing }, { app: opts.appPassword, pricing: opts.pricingPassword })) {
      await client.query(s);
    }
    await client.query("COMMIT");
    const { rows } = await client.query<{ app_pricing: boolean; app_audit_update: boolean; pricing_usage: boolean }>(
      `SELECT has_schema_privilege($1, 'pricing', 'USAGE') AS app_pricing,
              has_table_privilege($1, 'public.audit_log', 'UPDATE') AS app_audit_update,
              has_schema_privilege($2, 'pricing', 'USAGE') AS pricing_usage`,
      [opts.app, opts.pricing],
    );
    const r = rows[0];
    if (r.app_pricing || r.app_audit_update || !r.pricing_usage) {
      throw new Error(`Role split verification failed: ${JSON.stringify(r)}`);
    }
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    await client.end();
  }
}

async function main() {
  await applyRoles(dbUrl().toString(), {
    app: process.env.APP_DB_ROLE || DEFAULT_ROLES.app,
    pricing: process.env.PRICING_DB_ROLE || DEFAULT_ROLES.pricing,
    appPassword: process.env.APP_DB_PASSWORD ?? "",
    pricingPassword: process.env.PRICING_DB_PASSWORD ?? "",
  });
  console.log("Database roles applied: the app role has no access to schema pricing.");
}

if (process.argv[1] && /db-roles\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
