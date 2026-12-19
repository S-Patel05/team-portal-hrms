import { immutableWhenTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * A secret version can be revoked once (sets revoked_at) and is then frozen; the
 * ciphertext of a version can never be edited. Owner: ENGINE.
 */
export const sqlStatements: SqlStatement[] = [
  immutableWhenTrigger("vault_secret_versions", "revoked_at"),
  {
    // The credential chain holds many keys per provider (two Anthropic keys, the second used when
    // the first runs out), so the old one-active-key-per-provider index is dropped (0015), and
    // dropped here too because tests and db:migrate re-apply this registry after migrations.
    name: "vault: many active keys per AI provider (credential chain)",
    sql: `DROP INDEX IF EXISTS vault_one_active_provider_key;`,
  },
  {
    name: "vault_secret_versions write-once ciphertext",
    sql: `CREATE OR REPLACE FUNCTION kw_vault_version_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.envelope IS DISTINCT FROM OLD.envelope OR NEW.secret_id <> OLD.secret_id OR NEW.version <> OLD.version THEN
    RAISE EXCEPTION 'vault secret versions are write-once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS kw_vault_version_guard ON "public"."vault_secret_versions";
CREATE TRIGGER kw_vault_version_guard BEFORE UPDATE ON "public"."vault_secret_versions"
  FOR EACH ROW EXECUTE FUNCTION kw_vault_version_guard();`,
  },
];
