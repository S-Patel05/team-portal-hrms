ALTER TYPE "public"."spec_doc_kind" ADD VALUE 'blueprint';--> statement-breakpoint
CREATE TABLE "gen_step_cache" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"step_kind" text NOT NULL,
	"prompt_version" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"output" jsonb NOT NULL,
	"cost_micros" integer DEFAULT 0 NOT NULL,
	"run_id" uuid,
	"step_key" text,
	"hits" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_hit_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "gen_blueprints" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "gen_blueprints" ADD COLUMN "spec_version_id" uuid;--> statement-breakpoint
ALTER TABLE "gen_step_cache" ADD CONSTRAINT "gen_step_cache_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gen_step_cache_key_uq" ON "gen_step_cache" USING btree ("project_id","idempotency_key");