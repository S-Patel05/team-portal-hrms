CREATE TABLE "ai_budget_reservations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"month" text NOT NULL,
	"run_id" uuid,
	"task_key" text NOT NULL,
	"amount_micros" bigint NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_project_req_counters" (
	"project_id" uuid NOT NULL,
	"doc_code" text NOT NULL,
	"kind" text NOT NULL,
	"next_n" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "spec_project_req_counters_project_id_doc_code_kind_pk" PRIMARY KEY("project_id","doc_code","kind")
);
--> statement-breakpoint
CREATE TABLE "spec_project_req_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"req_key" text NOT NULL,
	"block_id" text NOT NULL,
	"kind" text NOT NULL,
	"document_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD COLUMN "unpriced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD COLUMN "priced_as" text;--> statement-breakpoint
ALTER TABLE "spec_project_req_counters" ADD CONSTRAINT "spec_project_req_counters_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_project_req_keys" ADD CONSTRAINT "spec_project_req_keys_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_project_req_keys" ADD CONSTRAINT "spec_project_req_keys_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_budget_reservations_month_idx" ON "ai_budget_reservations" USING btree ("month","expires_at");--> statement-breakpoint
CREATE INDEX "ai_budget_reservations_run_idx" ON "ai_budget_reservations" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spec_project_req_keys_project_key_uq" ON "spec_project_req_keys" USING btree ("project_id","req_key");--> statement-breakpoint
-- Backfill (SPEC-02): project-scoped key counters start past every number any document of the
-- project already issued for the same code and kind (keys and legacy per-document counters).
INSERT INTO "spec_project_req_counters" ("project_id", "doc_code", "kind", "next_n")
SELECT s.project_id, s.doc_code, s.kind, max(s.n)
FROM (
  SELECT d.project_id, d.doc_code, k.kind, substring(k.req_key from '-([0-9]+)$')::int + 1 AS n
  FROM "spec_req_keys" k JOIN "spec_documents" d ON d.id = k.document_id
  UNION ALL
  SELECT d.project_id, d.doc_code, c.kind, c.next_n
  FROM "spec_req_counters" c JOIN "spec_documents" d ON d.id = c.document_id
) s
WHERE s.n IS NOT NULL
GROUP BY s.project_id, s.doc_code, s.kind
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Backfill the project-wide registry: the first allocation of each key in a project owns it.
INSERT INTO "spec_project_req_keys" ("id", "project_id", "req_key", "block_id", "kind", "document_id", "created_at")
SELECT DISTINCT ON (d.project_id, k.req_key) gen_random_uuid(), d.project_id, k.req_key, k.block_id, k.kind, k.document_id, k.created_at
FROM "spec_req_keys" k JOIN "spec_documents" d ON d.id = k.document_id
ORDER BY d.project_id, k.req_key, k.created_at, k.id
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Price rows for server-side refusal fallback targets (AIP-03), so a fallback iteration is
-- never metered at $0. USD micro-dollars per 1M tokens; cache writes 1.25x / 2x input.
INSERT INTO "ai_model_prices" ("id", "provider", "model_id", "label", "input_per_mtok", "output_per_mtok", "cache_read_per_mtok", "cache_write_5m_per_mtok", "cache_write_1h_per_mtok")
VALUES
  (gen_random_uuid(), 'anthropic', 'claude-opus-5', 'Claude Opus 5 (refusal fallback)', 5000000, 25000000, 500000, 6250000, 10000000),
  (gen_random_uuid(), 'anthropic', 'claude-opus-4-8', 'Claude Opus 4.8 (refusal fallback)', 5000000, 25000000, 500000, 6250000, 10000000),
  (gen_random_uuid(), 'anthropic', 'claude-sonnet-5', 'Claude Sonnet 5 (refusal fallback)', 2000000, 10000000, 200000, 2500000, 4000000)
ON CONFLICT DO NOTHING;
