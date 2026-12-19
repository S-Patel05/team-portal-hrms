ALTER TYPE "public"."attendance_source" ADD VALUE 'extension';--> statement-breakpoint
CREATE TABLE "extension_connect_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code_hash" text NOT NULL,
	"employee_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid,
	"extension_id" text NOT NULL,
	"device_label" text NOT NULL,
	"scopes" text[] NOT NULL,
	"code_challenge" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"grant_id" uuid
);
--> statement-breakpoint
CREATE TABLE "extension_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"client_kind" text DEFAULT 'chrome_extension' NOT NULL,
	"extension_id" text NOT NULL,
	"device_label" text NOT NULL,
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"last_ip" text,
	"last_user_agent" text,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoke_reason" text
);
--> statement-breakpoint
CREATE TABLE "extension_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"grant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"family_id" uuid NOT NULL,
	"parent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "extension_connect_codes" ADD CONSTRAINT "extension_connect_codes_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_grants" ADD CONSTRAINT "extension_grants_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_tokens" ADD CONSTRAINT "extension_tokens_grant_id_extension_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."extension_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "extension_connect_codes_hash_uq" ON "extension_connect_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "extension_connect_codes_employee_idx" ON "extension_connect_codes" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "extension_grants_employee_idx" ON "extension_grants" USING btree ("employee_id","revoked_at");--> statement-breakpoint
CREATE INDEX "extension_grants_user_idx" ON "extension_grants" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_tokens_hash_uq" ON "extension_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "extension_tokens_grant_idx" ON "extension_tokens" USING btree ("grant_id","kind");