-- One provider account per (provider, subject): Better Auth treats duplicates as fatal and the
-- gate's first-link binding must be idempotent under concurrency (PITFALLS A3).
DROP INDEX IF EXISTS "accounts_provider_account_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "accounts_provider_account_uq" ON "accounts" USING btree ("provider_id","account_id");
