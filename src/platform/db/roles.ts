/**
 * Database role split (ARCHITECTURE §2, decision D5, PROP-04): the app role has NO rights
 * on schema `pricing` and cannot UPDATE/DELETE the audit log; only the pricing role reads
 * and writes pricing. Applied by the migrate job (`pnpm db:roles`, as the database owner)
 * and checked at web/worker start in production (`assertPricingIsolated`).
 *
 * Pure SQL builders (no server imports) so the statements are unit-tested; role names
 * must be plain identifiers and passwords are passed as escaped literals.
 */

export interface RoleNames {
  app: string;
  pricing: string;
}

export const DEFAULT_ROLES: RoleNames = { app: "app_rw", pricing: "pricing_rw" };

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

export function assertRoleName(name: string): string {
  if (!IDENT.test(name)) throw new Error(`Refusing unusual role name "${name}" (use lower-case letters, digits and _).`);
  return name;
}

/** Postgres string literal (standard_conforming_strings on): double every quote. */
export function sqlLiteral(value: string): string {
  if (value.includes("\0")) throw new Error("Passwords cannot contain NUL bytes.");
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Statements that create/refresh both roles and their grants. Idempotent: safe to run on
 * every deploy. `pgboss` is created (owned by the app role) so the worker can install and
 * migrate its own tables; existing pgboss objects are handed to the app role.
 */
export function roleStatements(roles: RoleNames, passwords: { app: string; pricing: string }): string[] {
  const app = assertRoleName(roles.app);
  const pricing = assertRoleName(roles.pricing);
  if (app === pricing) throw new Error("The app and pricing roles must differ.");
  return [
    `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${app}') THEN CREATE ROLE ${app} LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${pricing}') THEN CREATE ROLE ${pricing} LOGIN; END IF;
END $$`,
    `ALTER ROLE ${app} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${sqlLiteral(passwords.app)}`,
    `ALTER ROLE ${pricing} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${sqlLiteral(passwords.pricing)}`,
    // App role: everything in public except changing the audit log.
    `GRANT USAGE ON SCHEMA public TO ${app}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${app}`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${app}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${app}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${app}`,
    `REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_log FROM ${app}`,
    // pg-boss: the worker (app role) owns its queue schema.
    `CREATE SCHEMA IF NOT EXISTS pgboss`,
    `ALTER SCHEMA pgboss OWNER TO ${app}`,
    `DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'pgboss' AND c.relkind IN ('r', 'p', 'S', 'v') LOOP
    EXECUTE format('ALTER %s pgboss.%I OWNER TO ${app}', CASE r.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' ELSE 'TABLE' END, r.relname);
  END LOOP;
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'pgboss' LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO ${app}', r.sig);
  END LOOP;
END $$`,
    // Pricing: only the pricing role; the app role gets nothing (PROP-04).
    `CREATE SCHEMA IF NOT EXISTS pricing`,
    `REVOKE ALL ON SCHEMA pricing FROM PUBLIC`,
    `REVOKE ALL ON SCHEMA pricing FROM ${app}`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA pricing FROM ${app}`,
    `REVOKE ALL ON ALL SEQUENCES IN SCHEMA pricing FROM ${app}`,
    `GRANT USAGE ON SCHEMA pricing TO ${pricing}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pricing TO ${pricing}`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pricing TO ${pricing}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA pricing GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${pricing}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA pricing GRANT USAGE, SELECT ON SEQUENCES TO ${pricing}`,
  ];
}

/** Query that reports whether the CURRENT role can use the pricing schema. */
export const PRICING_USAGE_QUERY = `SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'pricing') AS present,
  COALESCE((SELECT has_schema_privilege(current_user, n.oid, 'USAGE') FROM pg_namespace n WHERE n.nspname = 'pricing'), false) AS usage,
  current_user AS role`;

type Queryable = { query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }> };

/**
 * Production start-up guard (PROP-04 structural defence): refuse to run the web or worker
 * process when the MAIN pool's role can use schema `pricing` (e.g. DATABASE_URL still
 * points at the database owner). Throws with an actionable message.
 */
export async function assertPricingIsolated(main: Queryable): Promise<void> {
  const { rows } = await main.query(PRICING_USAGE_QUERY);
  const row = rows[0] ?? {};
  if (row.present && row.usage) {
    throw new Error(
      `DATABASE_URL connects as "${String(row.role)}", which can read the pricing schema. In production DATABASE_URL must use the app role ` +
        `(created by \`pnpm db:roles\` in the migrate job) and PRICING_DATABASE_URL the pricing role.`,
    );
  }
}
