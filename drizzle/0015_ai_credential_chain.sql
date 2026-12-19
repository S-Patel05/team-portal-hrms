CREATE TYPE "public"."ai_credential_test" AS ENUM('untested', 'testing', 'ok', 'failed');--> statement-breakpoint
CREATE TYPE "public"."ai_credential_type" AS ENUM('anthropic', 'openai', 'gemini', 'xai', 'anthropic_compatible', 'openai_compatible');--> statement-breakpoint
ALTER TYPE "public"."ai_provider" ADD VALUE 'gemini';--> statement-breakpoint
ALTER TYPE "public"."ai_provider" ADD VALUE 'xai';--> statement-breakpoint
CREATE TABLE "ai_chain_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" "ai_credential_test" DEFAULT 'testing' NOT NULL,
	"requested_by" uuid,
	"answered_by" uuid,
	"model" text,
	"attempts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_credentials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"type" "ai_credential_type" NOT NULL,
	"label" text NOT NULL,
	"secret_id" uuid NOT NULL,
	"priority" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"default_model" text,
	"model_map" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"base_url" text,
	"auth_header" text,
	"monthly_cap_micros" bigint DEFAULT 0 NOT NULL,
	"cooling_until" timestamp with time zone,
	"cooling_reason" text,
	"needs_attention" boolean DEFAULT false NOT NULL,
	"attention_reason" text,
	"last_success_at" timestamp with time zone,
	"last_error_at" timestamp with time zone,
	"last_error" text,
	"last_error_kind" text,
	"test_status" "ai_credential_test" DEFAULT 'untested' NOT NULL,
	"test_message" text,
	"tested_at" timestamp with time zone,
	"created_by" uuid,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_budget_reservations" ADD COLUMN "credential_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD COLUMN "credential_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD COLUMN "chain_note" text;--> statement-breakpoint
ALTER TABLE "ai_chain_checks" ADD CONSTRAINT "ai_chain_checks_requested_by_employees_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_chain_checks" ADD CONSTRAINT "ai_chain_checks_answered_by_ai_credentials_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."ai_credentials"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_credentials" ADD CONSTRAINT "ai_credentials_secret_id_vault_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."vault_secrets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_credentials" ADD CONSTRAINT "ai_credentials_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_credentials" ADD CONSTRAINT "ai_credentials_removed_by_employees_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_credentials_secret_uq" ON "ai_credentials" USING btree ("secret_id");--> statement-breakpoint
CREATE INDEX "ai_credentials_priority_idx" ON "ai_credentials" USING btree ("removed_at","priority");--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_credential_id_ai_credentials_id_fk" FOREIGN KEY ("credential_id") REFERENCES "public"."ai_credentials"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_usage_credential_idx" ON "ai_usage_events" USING btree ("credential_id","month");--> statement-breakpoint
-- Keys saved before the chain (one per provider) become its first credentials, Anthropic first.
INSERT INTO "ai_credentials" ("id", "type", "label", "secret_id", "priority", "enabled", "test_status", "created_by")
SELECT gen_random_uuid(), s."provider"::"ai_credential_type", s."label", s."id",
  (row_number() OVER (ORDER BY CASE s."provider" WHEN 'anthropic' THEN 0 ELSE 1 END, s."created_at"))::int - 1,
  true, 'untested', s."created_by"
FROM "vault_secrets" s
WHERE s."kind" = 'ai_provider' AND s."status" = 'active' AND s."provider" IN ('anthropic', 'openai')
  AND NOT EXISTS (SELECT 1 FROM "ai_credentials" c WHERE c."secret_id" = s."id");
--> statement-breakpoint
-- The chain holds many keys per provider: the old one-active-key-per-provider index would refuse
-- a second Anthropic (or any) key. The legacy single-key form is retired once the chain has a key.
DROP INDEX IF EXISTS "vault_one_active_provider_key";
