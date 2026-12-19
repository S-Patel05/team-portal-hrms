CREATE TYPE "public"."gen_finding_status" AS ENUM('open', 'resolved', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."gen_question_status" AS ENUM('open', 'answered', 'assumed', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."gen_suggestion_status" AS ENUM('pending', 'ready', 'accepted', 'rejected', 'stale', 'failed');--> statement-breakpoint
CREATE TYPE "public"."proposal_review_status" AS ENUM('assigned', 'submitted', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."proposal_status" AS ENUM('draft', 'in_review', 'ready', 'sent', 'accepted', 'declined', 'archived');--> statement-breakpoint
CREATE TYPE "public"."export_audience" AS ENUM('internal', 'manager', 'client', 'client_priced');--> statement-breakpoint
CREATE TYPE "public"."export_format" AS ENUM('pdf', 'docx');--> statement-breakpoint
CREATE TYPE "public"."export_status" AS ENUM('queued', 'rendering', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."share_audience" AS ENUM('client', 'client_priced');--> statement-breakpoint
CREATE TYPE "public"."demo_status" AS ENUM('queued', 'generating', 'validating', 'ready', 'failed');--> statement-breakpoint
CREATE TABLE "gen_blueprints" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"data" jsonb NOT NULL,
	"word_count" integer NOT NULL,
	"origin" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"downgraded" integer DEFAULT 0 NOT NULL,
	"run_id" uuid,
	"prompt_version" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gen_findings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"run_id" uuid,
	"origin" text NOT NULL,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"block_ids" text[] DEFAULT '{}' NOT NULL,
	"module_code" text,
	"description" text NOT NULL,
	"suggested_fix" text DEFAULT '' NOT NULL,
	"question_for_client" text DEFAULT '' NOT NULL,
	"would_assume" text DEFAULT '' NOT NULL,
	"personas" text[] DEFAULT '{}' NOT NULL,
	"status" "gen_finding_status" DEFAULT 'open' NOT NULL,
	"resolution_note" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"question_block_id" text,
	"spec_hash" text,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gen_project_state" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"confirmed_modules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"modules_confirmed_at" timestamp with time zone,
	"modules_confirmed_by" uuid,
	"team_notes" text DEFAULT '' NOT NULL,
	"spec_document_id" uuid,
	"outline" jsonb,
	"module_headings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"generated_hash" text,
	"engine_hashes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"generated_at" timestamp with time zone,
	"generation_run_id" uuid,
	"verification" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"blind_passes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gen_questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"topic_key" text NOT NULL,
	"area" text NOT NULL,
	"text" text NOT NULL,
	"why_it_matters" text DEFAULT '' NOT NULL,
	"blocking" boolean DEFAULT false NOT NULL,
	"answer_format" text DEFAULT 'short_text' NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"default_assumption" text DEFAULT '' NOT NULL,
	"resolves" text[] DEFAULT '{}' NOT NULL,
	"priority_score" integer DEFAULT 0 NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"origin" text DEFAULT 'engine' NOT NULL,
	"status" "gen_question_status" DEFAULT 'open' NOT NULL,
	"answer" text DEFAULT '' NOT NULL,
	"answered_by_kind" text,
	"answered_by_name" text,
	"answered_by_employee_id" uuid,
	"answer_channel" text,
	"answered_at" timestamp with time zone,
	"recorded_by" uuid,
	"dismiss_reason" text,
	"spec_block_id" text,
	"run_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gen_scores" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"overall" integer NOT NULL,
	"data" jsonb NOT NULL,
	"reason" text NOT NULL,
	"document_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gen_suggestions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"heading_id" text NOT NULL,
	"section_title" text NOT NULL,
	"section_key" text NOT NULL,
	"instruction" text NOT NULL,
	"status" "gen_suggestion_status" DEFAULT 'pending' NOT NULL,
	"run_id" uuid,
	"base_hashes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"base_blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"proposed" jsonb,
	"verification" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"withdrawn" text[] DEFAULT '{}' NOT NULL,
	"side" jsonb DEFAULT '{"glossary":[],"assumptions":[],"risks":[],"questions":[]}'::jsonb NOT NULL,
	"trace_links" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"requested_by" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gen_understandings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"data" jsonb NOT NULL,
	"evidence" jsonb NOT NULL,
	"verification" jsonb NOT NULL,
	"digest_warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_ids" text[] DEFAULT '{}' NOT NULL,
	"answer_count" integer DEFAULT 0 NOT NULL,
	"run_id" uuid,
	"prompt_version" text NOT NULL,
	"model" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proposal_estimates" (
	"proposal_id" uuid NOT NULL,
	"block_id" text NOT NULL,
	"effort_tenths" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_estimates_proposal_id_block_id_pk" PRIMARY KEY("proposal_id","block_id")
);
--> statement-breakpoint
CREATE TABLE "proposal_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"actor_id" uuid,
	"summary" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proposal_narrative_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"sections" jsonb NOT NULL,
	"source" text NOT NULL,
	"run_id" uuid,
	"model" text,
	"price_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proposal_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"assigned_by" uuid NOT NULL,
	"status" "proposal_review_status" DEFAULT 'assigned' NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"verdict" text,
	"summary" text DEFAULT '' NOT NULL,
	"tier_feedback" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approval_request_id" uuid,
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proposal_tiers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"phases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"deliverables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"scope_block_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"overhead_tenths" integer DEFAULT 0 NOT NULL,
	"overhead_note" text DEFAULT '' NOT NULL,
	"pricing_ref" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"spec_document_id" uuid NOT NULL,
	"baseline_id" uuid NOT NULL,
	"spec_version_id" uuid NOT NULL,
	"baseline_label" text NOT NULL,
	"baseline_hash" text NOT NULL,
	"title" text NOT NULL,
	"reference" text NOT NULL,
	"status" "proposal_status" DEFAULT 'draft' NOT NULL,
	"valid_until" date,
	"recommended_tier_id" uuid,
	"accepted_tier_id" uuid,
	"proposal_document_id" uuid,
	"decision_note" text,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"sent_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "export_artifacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"document_kind" text NOT NULL,
	"version_id" uuid,
	"version_label" text NOT NULL,
	"version_state" text NOT NULL,
	"baselined" boolean DEFAULT false NOT NULL,
	"content_hash" text NOT NULL,
	"format" "export_format" NOT NULL,
	"audience" "export_audience" NOT NULL,
	"includes_pricing" boolean DEFAULT false NOT NULL,
	"kit_id" uuid NOT NULL,
	"kit_version" integer NOT NULL,
	"template_version" integer DEFAULT 2 NOT NULL,
	"page_size" text DEFAULT 'letter' NOT NULL,
	"document_number" text NOT NULL,
	"title" text NOT NULL,
	"status" "export_status" DEFAULT 'queued' NOT NULL,
	"file_id" uuid,
	"file_sha256" text,
	"size_bytes" integer,
	"pages" integer,
	"checks" jsonb,
	"error" text,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "brand_kits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"company_name" text NOT NULL,
	"legal_entity_name" text NOT NULL,
	"website" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"signatory_name" text DEFAULT '' NOT NULL,
	"signatory_title" text DEFAULT '' NOT NULL,
	"footer_note" text DEFAULT '' NOT NULL,
	"page_size" text DEFAULT 'letter' NOT NULL,
	"legal_title" text DEFAULT 'Terms and conditions' NOT NULL,
	"legal_sections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"legal_review_pending" boolean DEFAULT true NOT NULL,
	"logo_file_id" uuid,
	"letterhead_file_id" uuid,
	"seal_file_id" uuid,
	"signature_file_id" uuid,
	"change_note" text DEFAULT '' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" uuid
);
--> statement-breakpoint
CREATE TABLE "share_acknowledgements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"link_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"version_label" text NOT NULL,
	"content_hash" text NOT NULL,
	"signer_name" text NOT NULL,
	"signer_title" text DEFAULT '' NOT NULL,
	"signer_email" text NOT NULL,
	"statement" text NOT NULL,
	"statement_version" integer NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "share_email_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"link_id" uuid NOT NULL,
	"email" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "share_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"token_hint" text NOT NULL,
	"project_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"version_label" text NOT NULL,
	"content_hash" text NOT NULL,
	"audience" "share_audience" DEFAULT 'client' NOT NULL,
	"kit_id" uuid NOT NULL,
	"kit_version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"pdf_artifact_id" uuid,
	"demo_id" uuid,
	"label" text DEFAULT '' NOT NULL,
	"recipient_name" text DEFAULT '' NOT NULL,
	"recipient_email" text DEFAULT '' NOT NULL,
	"require_email_code" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoke_reason" text,
	"view_count" integer DEFAULT 0 NOT NULL,
	"last_viewed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "share_views" (
	"id" uuid PRIMARY KEY NOT NULL,
	"link_id" uuid,
	"outcome" text NOT NULL,
	"ip_hash" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"version_label" text NOT NULL,
	"spec_content_hash" text NOT NULL,
	"tier_key" text NOT NULL,
	"tier_name" text NOT NULL,
	"scope" jsonb NOT NULL,
	"proposal_id" uuid,
	"proposal_tier_id" uuid,
	"scope_hash" text,
	"demo_version" integer NOT NULL,
	"status" "demo_status" DEFAULT 'queued' NOT NULL,
	"config" jsonb,
	"html" text,
	"html_sha256" text,
	"size_bytes" integer,
	"validation" jsonb,
	"provider" text,
	"model" text,
	"cost_micros" integer,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "pricing"."cr_price_impacts" (
	"pricing_ref" text PRIMARY KEY NOT NULL,
	"change_request_id" uuid NOT NULL,
	"spec_document_id" uuid NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"delta_minor" bigint NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."payment_milestones" (
	"id" uuid PRIMARY KEY NOT NULL,
	"pricing_ref" text NOT NULL,
	"proposal_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"label" text NOT NULL,
	"trigger" text DEFAULT '' NOT NULL,
	"percent_bp" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."price_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"pricing_ref" text NOT NULL,
	"proposal_id" uuid,
	"kind" text NOT NULL,
	"actor_id" uuid,
	"actor_name" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."price_line_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"pricing_ref" text NOT NULL,
	"proposal_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text DEFAULT 'fee' NOT NULL,
	"label" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"quantity_hundredths" integer NOT NULL,
	"unit" text DEFAULT 'fixed' NOT NULL,
	"unit_minor" bigint NOT NULL,
	"amount_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."tier_prices" (
	"pricing_ref" text PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"tier_id" uuid NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"total_minor" bigint DEFAULT 0 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gen_blueprints" ADD CONSTRAINT "gen_blueprints_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_blueprints" ADD CONSTRAINT "gen_blueprints_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_findings" ADD CONSTRAINT "gen_findings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_findings" ADD CONSTRAINT "gen_findings_resolved_by_employees_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_project_state" ADD CONSTRAINT "gen_project_state_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_project_state" ADD CONSTRAINT "gen_project_state_modules_confirmed_by_employees_id_fk" FOREIGN KEY ("modules_confirmed_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_questions" ADD CONSTRAINT "gen_questions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_questions" ADD CONSTRAINT "gen_questions_answered_by_employee_id_employees_id_fk" FOREIGN KEY ("answered_by_employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_questions" ADD CONSTRAINT "gen_questions_recorded_by_employees_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_questions" ADD CONSTRAINT "gen_questions_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_scores" ADD CONSTRAINT "gen_scores_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_scores" ADD CONSTRAINT "gen_scores_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_suggestions" ADD CONSTRAINT "gen_suggestions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_suggestions" ADD CONSTRAINT "gen_suggestions_requested_by_employees_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_suggestions" ADD CONSTRAINT "gen_suggestions_decided_by_employees_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_understandings" ADD CONSTRAINT "gen_understandings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gen_understandings" ADD CONSTRAINT "gen_understandings_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_estimates" ADD CONSTRAINT "proposal_estimates_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_estimates" ADD CONSTRAINT "proposal_estimates_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_events" ADD CONSTRAINT "proposal_events_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_events" ADD CONSTRAINT "proposal_events_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_narrative_versions" ADD CONSTRAINT "proposal_narrative_versions_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_narrative_versions" ADD CONSTRAINT "proposal_narrative_versions_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_reviews" ADD CONSTRAINT "proposal_reviews_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_reviews" ADD CONSTRAINT "proposal_reviews_reviewer_id_employees_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_reviews" ADD CONSTRAINT "proposal_reviews_assigned_by_employees_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_tiers" ADD CONSTRAINT "proposal_tiers_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_spec_document_id_spec_documents_id_fk" FOREIGN KEY ("spec_document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_baseline_id_spec_baselines_id_fk" FOREIGN KEY ("baseline_id") REFERENCES "public"."spec_baselines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_spec_version_id_spec_versions_id_fk" FOREIGN KEY ("spec_version_id") REFERENCES "public"."spec_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_proposal_document_id_spec_documents_id_fk" FOREIGN KEY ("proposal_document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_artifacts" ADD CONSTRAINT "export_artifacts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_artifacts" ADD CONSTRAINT "export_artifacts_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_artifacts" ADD CONSTRAINT "export_artifacts_kit_id_brand_kits_id_fk" FOREIGN KEY ("kit_id") REFERENCES "public"."brand_kits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_artifacts" ADD CONSTRAINT "export_artifacts_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_artifacts" ADD CONSTRAINT "export_artifacts_requested_by_employees_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_kits" ADD CONSTRAINT "brand_kits_logo_file_id_files_id_fk" FOREIGN KEY ("logo_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_kits" ADD CONSTRAINT "brand_kits_letterhead_file_id_files_id_fk" FOREIGN KEY ("letterhead_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_kits" ADD CONSTRAINT "brand_kits_seal_file_id_files_id_fk" FOREIGN KEY ("seal_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_kits" ADD CONSTRAINT "brand_kits_signature_file_id_files_id_fk" FOREIGN KEY ("signature_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_kits" ADD CONSTRAINT "brand_kits_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_kits" ADD CONSTRAINT "brand_kits_published_by_employees_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_acknowledgements" ADD CONSTRAINT "share_acknowledgements_link_id_share_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."share_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_email_codes" ADD CONSTRAINT "share_email_codes_link_id_share_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."share_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_kit_id_brand_kits_id_fk" FOREIGN KEY ("kit_id") REFERENCES "public"."brand_kits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_pdf_artifact_id_export_artifacts_id_fk" FOREIGN KEY ("pdf_artifact_id") REFERENCES "public"."export_artifacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_revoked_by_employees_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_views" ADD CONSTRAINT "share_views_link_id_share_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."share_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demos" ADD CONSTRAINT "demos_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demos" ADD CONSTRAINT "demos_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demos" ADD CONSTRAINT "demos_requested_by_employees_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gen_blueprints_uq" ON "gen_blueprints" USING btree ("project_id","version");--> statement-breakpoint
CREATE INDEX "gen_findings_doc_idx" ON "gen_findings" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "gen_questions_topic_uq" ON "gen_questions" USING btree ("project_id","topic_key");--> statement-breakpoint
CREATE UNIQUE INDEX "gen_questions_number_uq" ON "gen_questions" USING btree ("project_id","number");--> statement-breakpoint
CREATE INDEX "gen_scores_project_idx" ON "gen_scores" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "gen_suggestions_doc_idx" ON "gen_suggestions" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "gen_understandings_uq" ON "gen_understandings" USING btree ("project_id","version");--> statement-breakpoint
CREATE INDEX "proposal_events_proposal_idx" ON "proposal_events" USING btree ("proposal_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_narrative_versions_no_uq" ON "proposal_narrative_versions" USING btree ("proposal_id","version_no");--> statement-breakpoint
CREATE INDEX "proposal_reviews_proposal_idx" ON "proposal_reviews" USING btree ("proposal_id");--> statement-breakpoint
CREATE INDEX "proposal_reviews_reviewer_idx" ON "proposal_reviews" USING btree ("reviewer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_reviews_open_uq" ON "proposal_reviews" USING btree ("proposal_id","reviewer_id") WHERE "proposal_reviews"."status" = 'assigned';--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_tiers_key_uq" ON "proposal_tiers" USING btree ("proposal_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_tiers_pricing_ref_uq" ON "proposal_tiers" USING btree ("pricing_ref");--> statement-breakpoint
CREATE INDEX "proposal_tiers_proposal_idx" ON "proposal_tiers" USING btree ("proposal_id","position");--> statement-breakpoint
CREATE INDEX "proposals_project_idx" ON "proposals" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "proposals_spec_idx" ON "proposals" USING btree ("spec_document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "proposals_reference_uq" ON "proposals" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "proposals_document_uq" ON "proposals" USING btree ("proposal_document_id");--> statement-breakpoint
CREATE INDEX "export_artifacts_project_idx" ON "export_artifacts" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "export_artifacts_document_idx" ON "export_artifacts" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "export_artifacts_cache_uq" ON "export_artifacts" USING btree ("version_id","format","audience","kit_id","template_version") WHERE "export_artifacts"."baselined" and "export_artifacts"."status" <> 'failed' and not "export_artifacts"."includes_pricing";--> statement-breakpoint
CREATE UNIQUE INDEX "brand_kits_version_uq" ON "brand_kits" USING btree ("version");--> statement-breakpoint
CREATE INDEX "brand_kits_published_idx" ON "brand_kits" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "share_acks_link_idx" ON "share_acknowledgements" USING btree ("link_id");--> statement-breakpoint
CREATE INDEX "share_acks_document_idx" ON "share_acknowledgements" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "share_email_codes_link_idx" ON "share_email_codes" USING btree ("link_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "share_links_token_hash_uq" ON "share_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "share_links_project_idx" ON "share_links" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "share_links_document_idx" ON "share_links" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "share_views_link_idx" ON "share_views" USING btree ("link_id","created_at");--> statement-breakpoint
CREATE INDEX "demos_project_idx" ON "demos" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "demos_document_idx" ON "demos" USING btree ("document_id","tier_key");--> statement-breakpoint
CREATE INDEX "demos_proposal_idx" ON "demos" USING btree ("proposal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "demos_version_uq" ON "demos" USING btree ("document_id","tier_key","demo_version") WHERE "demos"."proposal_tier_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "demos_proposal_tier_version_uq" ON "demos" USING btree ("proposal_tier_id","demo_version") WHERE "demos"."proposal_tier_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "cr_price_impacts_cr_uq" ON "pricing"."cr_price_impacts" USING btree ("change_request_id");--> statement-breakpoint
CREATE INDEX "cr_price_impacts_doc_idx" ON "pricing"."cr_price_impacts" USING btree ("spec_document_id");--> statement-breakpoint
CREATE INDEX "payment_milestones_ref_idx" ON "pricing"."payment_milestones" USING btree ("pricing_ref","position");--> statement-breakpoint
CREATE INDEX "price_events_ref_idx" ON "pricing"."price_events" USING btree ("pricing_ref","created_at");--> statement-breakpoint
CREATE INDEX "price_events_proposal_idx" ON "pricing"."price_events" USING btree ("proposal_id") WHERE "pricing"."price_events"."proposal_id" is not null;--> statement-breakpoint
CREATE INDEX "price_line_items_ref_idx" ON "pricing"."price_line_items" USING btree ("pricing_ref","position");--> statement-breakpoint
CREATE INDEX "tier_prices_proposal_idx" ON "pricing"."tier_prices" USING btree ("proposal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tier_prices_tier_uq" ON "pricing"."tier_prices" USING btree ("tier_id");