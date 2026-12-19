CREATE SCHEMA IF NOT EXISTS "pricing";
--> statement-breakpoint
CREATE TYPE "public"."checklist_item_action" AS ENUM('none', 'deactivate_account', 'asset_return', 'revoke_alternate_emails');--> statement-breakpoint
CREATE TYPE "public"."checklist_kind" AS ENUM('onboarding', 'offboarding');--> statement-breakpoint
CREATE TYPE "public"."checklist_item_owner" AS ENUM('employee', 'manager', 'people_team', 'it');--> statement-breakpoint
CREATE TYPE "public"."employee_document_kind" AS ENUM('contract', 'id', 'nda', 'offer_letter', 'tax', 'certificate', 'other');--> statement-breakpoint
CREATE TYPE "public"."employee_status" AS ENUM('active', 'inactive', 'archived');--> statement-breakpoint
CREATE TYPE "public"."employment_type" AS ENUM('full_time', 'part_time', 'contract', 'intern');--> statement-breakpoint
CREATE TYPE "public"."payment_mode" AS ENUM('bank_transfer', 'wise', 'cash', 'cheque', 'other');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('super_admin', 'admin', 'manager', 'team_lead', 'employee');--> statement-breakpoint
CREATE TYPE "public"."work_location" AS ENUM('remote', 'office', 'hybrid');--> statement-breakpoint
CREATE TYPE "public"."attendance_event_kind" AS ENUM('clock_in', 'clock_out', 'break_start', 'break_end', 'mode_change', 'correction_applied', 'session_closed_incomplete');--> statement-breakpoint
CREATE TYPE "public"."attendance_session_status" AS ENUM('open', 'closed', 'incomplete', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."attendance_source" AS ENUM('dashboard', 'header', 'palette', 'attendance_page', 'correction', 'system');--> statement-breakpoint
CREATE TYPE "public"."attendance_break_kind" AS ENUM('break', 'lunch', 'prayer');--> statement-breakpoint
CREATE TYPE "public"."attendance_correction_status" AS ENUM('pending', 'approved', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."attendance_work_mode" AS ENUM('office', 'remote');--> statement-breakpoint
CREATE TYPE "public"."presence_source" AS ENUM('manual', 'attendance', 'leave', 'system');--> statement-breakpoint
CREATE TYPE "public"."presence_status" AS ENUM('available', 'away', 'in_meeting', 'on_break', 'lunch', 'prayer', 'focus', 'off', 'on_leave', 'offline');--> statement-breakpoint
CREATE TYPE "public"."action_item_event_kind" AS ENUM('created', 'status_changed', 'assigned', 'claimed', 'updated', 'commented', 'linked', 'unlinked', 'deleted');--> statement-breakpoint
CREATE TYPE "public"."action_item_link_type" AS ENUM('project', 'spec', 'requirement');--> statement-breakpoint
CREATE TYPE "public"."action_item_priority" AS ENUM('low', 'medium', 'high', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."action_item_status" AS ENUM('todo', 'in_progress', 'blocked', 'done');--> statement-breakpoint
CREATE TYPE "public"."eod_item_kind" AS ENUM('done', 'in_progress', 'blocker', 'tomorrow');--> statement-breakpoint
CREATE TYPE "public"."eod_status" AS ENUM('draft', 'submitted', 'reviewed');--> statement-breakpoint
CREATE TYPE "public"."disbursement_ack_kind" AS ENUM('received', 'discrepancy');--> statement-breakpoint
CREATE TYPE "public"."compensation_reason" AS ENUM('initial', 'raise', 'promotion', 'adjustment', 'correction');--> statement-breakpoint
CREATE TYPE "public"."disbursement_rail" AS ENUM('ibft', 'raast', 'rtgs', 'wise', 'cash', 'cheque', 'other');--> statement-breakpoint
CREATE TYPE "public"."pay_line_source" AS ENUM('compensation', 'lop', 'manual');--> statement-breakpoint
CREATE TYPE "public"."lop_source" AS ENUM('leave', 'manual', 'none');--> statement-breakpoint
CREATE TYPE "public"."pay_line_kind" AS ENUM('earning', 'deduction');--> statement-breakpoint
CREATE TYPE "public"."payroll_run_status" AS ENUM('draft', 'in_review', 'approved', 'funded', 'disbursing', 'reconciled', 'published', 'closed');--> statement-breakpoint
CREATE TYPE "public"."expense_payment_method" AS ENUM('card', 'bank_transfer', 'cash', 'wise', 'cheque', 'other');--> statement-breakpoint
CREATE TYPE "public"."expense_status" AS ENUM('pending_approval', 'approved', 'rejected', 'recorded');--> statement-breakpoint
CREATE TYPE "public"."fx_rate_source" AS ENUM('payroll_run', 'manual', 'same_currency');--> statement-breakpoint
CREATE TYPE "public"."vault_secret_check" AS ENUM('unchecked', 'checking', 'ok', 'failed');--> statement-breakpoint
CREATE TYPE "public"."vault_secret_kind" AS ENUM('ai_provider', 'client_system');--> statement-breakpoint
CREATE TYPE "public"."vault_secret_status" AS ENUM('active', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."ai_call_outcome" AS ENUM('ok', 'refusal', 'max_tokens', 'error');--> statement-breakpoint
CREATE TYPE "public"."ai_effort" AS ENUM('low', 'medium', 'high', 'xhigh', 'max');--> statement-breakpoint
CREATE TYPE "public"."ai_provider" AS ENUM('anthropic', 'openai', 'fake');--> statement-breakpoint
CREATE TYPE "public"."client_status" AS ENUM('prospect', 'active', 'archived');--> statement-breakpoint
CREATE TYPE "public"."project_member_role" AS ENUM('owner', 'member', 'reviewer');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('intake', 'discovery', 'specification', 'proposal', 'delivery', 'on_hold', 'closed');--> statement-breakpoint
CREATE TYPE "public"."project_type" AS ENUM('new_build', 'update_existing', 'integration');--> statement-breakpoint
CREATE TYPE "public"."engine_chat_role" AS ENUM('user', 'assistant', 'notice');--> statement-breakpoint
CREATE TYPE "public"."engine_chat_status" AS ENUM('complete', 'streaming', 'failed', 'stopped');--> statement-breakpoint
CREATE TYPE "public"."engine_run_status" AS ENUM('queued', 'running', 'waiting_input', 'succeeded', 'failed', 'cancelled', 'stopped_budget');--> statement-breakpoint
CREATE TYPE "public"."engine_source_kind" AS ENUM('file', 'text', 'connector');--> statement-breakpoint
CREATE TYPE "public"."engine_source_status" AS ENUM('pending', 'processing', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."engine_step_status" AS ENUM('pending', 'queued', 'running', 'succeeded', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."connector_auth" AS ENUM('none', 'bearer', 'header', 'query');--> statement-breakpoint
CREATE TYPE "public"."connector_status" AS ENUM('active', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."connector_probe_status" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."spec_cr_status" AS ENUM('proposed', 'in_progress', 'submitted', 'approved', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."spec_doc_kind" AS ENUM('srs', 'proposal');--> statement-breakpoint
CREATE TYPE "public"."spec_review_status" AS ENUM('assigned', 'in_progress', 'submitted', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."spec_version_state" AS ENUM('saved', 'baselined', 'superseded');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_employee_id" uuid,
	"actor_name" text,
	"on_behalf_of_employee_id" uuid,
	"impersonator_employee_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"outcome" text DEFAULT 'success' NOT NULL,
	"sensitivity" text DEFAULT 'normal' NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"request_id" text
);
--> statement-breakpoint
CREATE TABLE "permission_overrides" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"permission" text NOT NULL,
	"effect" text NOT NULL,
	"scope" text DEFAULT 'org' NOT NULL,
	"reason" text NOT NULL,
	"granted_by" uuid,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid
);
--> statement-breakpoint
CREATE TABLE "view_as_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"impersonator_id" uuid NOT NULL,
	"target_employee_id" uuid NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"singleton_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_id" text,
	"storage_key" text NOT NULL,
	"driver" text NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"uploaded_by" uuid,
	"immutable" text DEFAULT 'no' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "files_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"category" text NOT NULL,
	"in_app" boolean DEFAULT true NOT NULL,
	"email" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"recipient_id" uuid NOT NULL,
	"type" text NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"href" text,
	"entity_type" text,
	"entity_id" text,
	"actor_id" uuid,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"email_status" text DEFAULT 'none' NOT NULL,
	"email_scheduled_for" timestamp with time zone,
	"emailed_at" timestamp with time zone,
	"dedupe_key" text
);
--> statement-breakpoint
CREATE TABLE "approval_delegations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"delegator_id" uuid NOT NULL,
	"delegate_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"types" text[],
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"requester_id" uuid NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"href" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"current_step" integer DEFAULT 0 NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "approval_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL,
	"step_index" integer NOT NULL,
	"label" text NOT NULL,
	"approver_ids" uuid[] NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"decided_by" uuid,
	"decided_on_behalf_of" uuid,
	"comment" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" uuid NOT NULL,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "sign_in_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text,
	"google_sub" text,
	"hosted_domain" text,
	"email_verified" boolean,
	"method" text NOT NULL,
	"outcome" text NOT NULL,
	"reason" text NOT NULL,
	"employee_id" uuid,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "allowed_emails" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"email" text NOT NULL,
	"note" text,
	"google_sub" text,
	"bound_at" timestamp with time zone,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "allowed_emails_google_sub_unique" UNIQUE("google_sub")
);
--> statement-breakpoint
CREATE TABLE "checklist_template_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"template_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"owner" "checklist_item_owner" DEFAULT 'people_team' NOT NULL,
	"due_offset_days" integer DEFAULT 0 NOT NULL,
	"action" "checklist_item_action" DEFAULT 'none' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "checklist_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" "checklist_kind" NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employee_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"name" text NOT NULL,
	"asset_tag" text,
	"serial_number" text,
	"issued_on" date NOT NULL,
	"returned_on" date,
	"condition" text,
	"issued_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employee_checklist_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"checklist_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"owner_id" uuid,
	"owner_label" text NOT NULL,
	"due_date" date,
	"action" "checklist_item_action" DEFAULT 'none' NOT NULL,
	"asset_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "employee_checklists" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" "checklist_kind" NOT NULL,
	"template_id" uuid,
	"title" text NOT NULL,
	"anchor_date" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"started_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "employee_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"kind" "employee_document_kind" DEFAULT 'other' NOT NULL,
	"title" text NOT NULL,
	"note" text,
	"expires_on" date,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid
);
--> statement-breakpoint
CREATE TABLE "employee_work_schedules" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"start_time" text DEFAULT '09:00' NOT NULL,
	"end_time" text DEFAULT '18:00' NOT NULL,
	"work_days" jsonb DEFAULT '[1,2,3,4,5]'::jsonb NOT NULL,
	"note" text,
	"last_working_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"employee_code" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"display_name" text NOT NULL,
	"work_email" text NOT NULL,
	"personal_email" text,
	"phone" text,
	"designation" text NOT NULL,
	"department" text NOT NULL,
	"employment_type" "employment_type" DEFAULT 'full_time' NOT NULL,
	"work_location" "work_location" DEFAULT 'remote' NOT NULL,
	"city" text,
	"country" text,
	"date_of_joining" date NOT NULL,
	"date_of_birth" date,
	"timezone" text DEFAULT 'Asia/Karachi' NOT NULL,
	"reporting_manager_id" uuid,
	"role" "role" DEFAULT 'employee' NOT NULL,
	"status" "employee_status" DEFAULT 'active' NOT NULL,
	"deactivated_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"address" text,
	"emergency_contact_name" text,
	"emergency_contact_phone" text,
	"emergency_contact_relation" text,
	"payment_mode" "payment_mode" DEFAULT 'bank_transfer' NOT NULL,
	"pay_currency" char(3) DEFAULT 'USD' NOT NULL,
	"bank_name" text,
	"bank_account_title" text,
	"bank_account_enc" jsonb,
	"bank_account_last4" text,
	"photo_file_id" uuid,
	"bio" text,
	"pronouns" text,
	"quiet_hours_start" text DEFAULT '21:00',
	"quiet_hours_end" text DEFAULT '08:00',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "employees_employee_code_unique" UNIQUE("employee_code"),
	CONSTRAINT "employees_work_email_unique" UNIQUE("work_email")
);
--> statement-breakpoint
CREATE TABLE "payout_reveal_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"reason" text NOT NULL,
	"client_public_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"result" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "team_memberships" (
	"id" uuid PRIMARY KEY NOT NULL,
	"team_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"is_lead" boolean DEFAULT false NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_types" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_types_name_unique" UNIQUE("name"),
	CONSTRAINT "team_types_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"team_type_id" uuid NOT NULL,
	"description" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teams_name_unique" UNIQUE("name"),
	CONSTRAINT "teams_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "company_settings" (
	"id" text PRIMARY KEY DEFAULT 'company' NOT NULL,
	"name" text NOT NULL,
	"legal_name" text NOT NULL,
	"contact" jsonb NOT NULL,
	"logo_file_id" uuid,
	"work_week" jsonb DEFAULT '[1,2,3,4,5]'::jsonb NOT NULL,
	"primary_timezone" text DEFAULT 'Asia/Karachi' NOT NULL,
	"secondary_timezone" text DEFAULT 'America/New_York' NOT NULL,
	"workspace_domain" text DEFAULT 'example.com' NOT NULL,
	"fiscal_year_start_month" integer DEFAULT 1 NOT NULL,
	"self_editable_fields" jsonb DEFAULT '["phone","personalEmail","address","city","emergencyContactName","emergencyContactPhone","emergencyContactRelation","bio","pronouns"]'::jsonb NOT NULL,
	"default_work_start" text DEFAULT '09:00' NOT NULL,
	"default_work_end" text DEFAULT '18:00' NOT NULL,
	"default_quiet_start" text DEFAULT '21:00' NOT NULL,
	"default_quiet_end" text DEFAULT '08:00' NOT NULL,
	"tagline" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_breaks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" "attendance_break_kind" DEFAULT 'break' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_corrections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"session_id" uuid,
	"work_date" date NOT NULL,
	"requested_clock_in_at" timestamp with time zone NOT NULL,
	"requested_clock_out_at" timestamp with time zone NOT NULL,
	"requested_break_minutes" integer DEFAULT 0 NOT NULL,
	"requested_work_mode" "attendance_work_mode" NOT NULL,
	"shift_template_id" uuid,
	"timezone" text NOT NULL,
	"shift_start_at" timestamp with time zone,
	"shift_end_at" timestamp with time zone,
	"reason" text NOT NULL,
	"original" jsonb,
	"status" "attendance_correction_status" DEFAULT 'pending' NOT NULL,
	"approval_request_id" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_comment" text,
	"resulting_session_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"session_id" uuid,
	"kind" "attendance_event_kind" NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"work_mode" "attendance_work_mode",
	"break_kind" "attendance_break_kind",
	"source" "attendance_source" NOT NULL,
	"actor_employee_id" uuid,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"shift_template_id" uuid,
	"timezone" text NOT NULL,
	"shift_start_at" timestamp with time zone,
	"shift_end_at" timestamp with time zone,
	"clock_in_at" timestamp with time zone NOT NULL,
	"clock_out_at" timestamp with time zone,
	"work_mode" "attendance_work_mode" NOT NULL,
	"status" "attendance_session_status" DEFAULT 'open' NOT NULL,
	"break_minutes" integer DEFAULT 0 NOT NULL,
	"worked_minutes" integer DEFAULT 0 NOT NULL,
	"flags" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source" "attendance_source" NOT NULL,
	"supersedes_id" uuid,
	"superseded_by_id" uuid,
	"correction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shift_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"shift_template_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shift_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"timezone" text NOT NULL,
	"start_local" text NOT NULL,
	"end_local" text NOT NULL,
	"work_days" jsonb DEFAULT '[1,2,3,4,5]'::jsonb NOT NULL,
	"break_minutes" integer DEFAULT 60 NOT NULL,
	"grace_late_minutes" integer DEFAULT 10 NOT NULL,
	"grace_early_minutes" integer DEFAULT 10 NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "presence_current" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"status" "presence_status" NOT NULL,
	"message" text,
	"expires_at" timestamp with time zone,
	"source" "presence_source" NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "presence_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"status" "presence_status" NOT NULL,
	"message" text,
	"expires_at" timestamp with time zone,
	"source" "presence_source" NOT NULL,
	"actor_employee_id" uuid,
	"reason" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "presence_leave_windows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"half_day" boolean DEFAULT false NOT NULL,
	"label" text,
	"ref_type" text DEFAULT 'leave_request' NOT NULL,
	"ref_id" text NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "action_item_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"item_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_item_comments_len" CHECK (char_length("action_item_comments"."body") between 1 and 4000)
);
--> statement-breakpoint
CREATE TABLE "action_item_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"item_id" uuid NOT NULL,
	"actor_id" uuid,
	"kind" "action_item_event_kind" NOT NULL,
	"from_status" "action_item_status",
	"to_status" "action_item_status",
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "action_item_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"item_id" uuid NOT NULL,
	"entity_type" "action_item_link_type" NOT NULL,
	"entity_id" text NOT NULL,
	"project_id" text,
	"ref_key" text,
	"label" text NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "action_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" "action_item_status" DEFAULT 'todo' NOT NULL,
	"priority" "action_item_priority" DEFAULT 'medium' NOT NULL,
	"due_date" date,
	"creator_id" uuid NOT NULL,
	"assignee_employee_id" uuid,
	"assignee_team_id" uuid,
	"is_personal" boolean DEFAULT false NOT NULL,
	"blocked_reason" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"completed_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_items_has_assignee" CHECK ("action_items"."assignee_employee_id" IS NOT NULL OR "action_items"."assignee_team_id" IS NOT NULL OR "action_items"."deleted_at" IS NOT NULL),
	CONSTRAINT "action_items_title_len" CHECK (char_length("action_items"."title") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "eod_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eod_comments_len" CHECK (char_length("eod_comments"."body") between 1 and 4000)
);
--> statement-breakpoint
CREATE TABLE "eod_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"kind" "eod_item_kind" NOT NULL,
	"text" text NOT NULL,
	"action_item_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_id" uuid,
	"resolution_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eod_items_text_len" CHECK (char_length("eod_items"."text") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "eod_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"timezone" text NOT NULL,
	"status" "eod_status" DEFAULT 'draft' NOT NULL,
	"minutes_worked" integer,
	"attendance_minutes" integer,
	"notes" text,
	"submitted_at" timestamp with time zone,
	"late" boolean DEFAULT false NOT NULL,
	"edited_after_submit_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eod_reports_minutes_range" CHECK ("eod_reports"."minutes_worked" IS NULL OR "eod_reports"."minutes_worked" between 0 and 1440)
);
--> statement-breakpoint
CREATE TABLE "leave_ledger" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"units" integer NOT NULL,
	"effective_date" date NOT NULL,
	"period" text,
	"request_id" uuid,
	"policy_id" uuid,
	"idempotency_key" text NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_ledger_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "leave_policies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"accrual_method" text NOT NULL,
	"annual_units" integer DEFAULT 0 NOT NULL,
	"unlimited" boolean DEFAULT false NOT NULL,
	"carry_over_cap_units" integer DEFAULT 0 NOT NULL,
	"carry_over_expiry_months" integer,
	"half_day_allowed" boolean DEFAULT true NOT NULL,
	"min_notice_days" integer DEFAULT 0 NOT NULL,
	"max_backdate_days" integer DEFAULT 0 NOT NULL,
	"max_consecutive_units" integer,
	"requires_attachment" boolean DEFAULT false NOT NULL,
	"attachment_after_units" integer,
	"prorate_joiners" boolean DEFAULT true NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"start_portion" text DEFAULT 'full' NOT NULL,
	"end_portion" text DEFAULT 'full' NOT NULL,
	"units" integer NOT NULL,
	"days" jsonb NOT NULL,
	"reason" text,
	"attachment_file_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"approval_request_id" uuid,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"decision_comment" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leave_settings" (
	"id" text PRIMARY KEY DEFAULT 'leave' NOT NULL,
	"approval_routing" text DEFAULT 'lead_then_manager' NOT NULL,
	"escalate_after_days" integer DEFAULT 3 NOT NULL,
	"show_type_to_team" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leave_types" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"paid" boolean DEFAULT true NOT NULL,
	"color" text DEFAULT 'info' NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_types_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "employee_holiday_calendars" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"calendar_id" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "holiday_calendars" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"country_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"timezone" text DEFAULT 'Asia/Karachi' NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holiday_calendars_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "holidays" (
	"id" uuid PRIMARY KEY NOT NULL,
	"calendar_id" uuid NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'public' NOT NULL,
	"provisional" boolean DEFAULT false NOT NULL,
	"observed_for" date,
	"source" text,
	"note" text,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" uuid,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "compensation_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"record_id" uuid NOT NULL,
	"line_type_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "compensation_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"reason" "compensation_reason" DEFAULT 'initial' NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "disbursement_acks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"disbursement_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" "disbursement_ack_kind" NOT NULL,
	"stated_pkr_minor" bigint,
	"message" text,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "disbursements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"remittance_id" uuid NOT NULL,
	"usd_net_minor" bigint NOT NULL,
	"expected_pkr_minor" bigint NOT NULL,
	"pkr_amount_minor" bigint NOT NULL,
	"rate_used" numeric(20, 10) NOT NULL,
	"fees_minor" bigint DEFAULT 0 NOT NULL,
	"transferred_on" date NOT NULL,
	"rail" "disbursement_rail" NOT NULL,
	"reference" text NOT NULL,
	"proof_file_id" uuid NOT NULL,
	"variance_note" text,
	"duplicate_proof_reason" text,
	"recorded_by" uuid,
	"locked_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pay_line_types" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"kind" "pay_line_kind" NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"recurring" boolean DEFAULT true NOT NULL,
	"lop_base" boolean DEFAULT false NOT NULL,
	"system" boolean DEFAULT false NOT NULL,
	"description" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_line_types_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "payroll_item_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"item_id" uuid NOT NULL,
	"line_type_id" uuid NOT NULL,
	"kind" "pay_line_kind" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"source" "pay_line_source" DEFAULT 'compensation' NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "payroll_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"compensation_record_id" uuid,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"gross_minor" bigint DEFAULT 0 NOT NULL,
	"deductions_minor" bigint DEFAULT 0 NOT NULL,
	"net_minor" bigint DEFAULT 0 NOT NULL,
	"working_days" integer NOT NULL,
	"lop_days_tenths" integer DEFAULT 0 NOT NULL,
	"lop_source" "lop_source" DEFAULT 'none' NOT NULL,
	"leave_balance_tenths" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_reconciliations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"opening_balance_minor" bigint NOT NULL,
	"closing_balance_minor" bigint NOT NULL,
	"stated_closing_balance_minor" bigint NOT NULL,
	"currency" char(3) DEFAULT 'PKR' NOT NULL,
	"snapshot" jsonb NOT NULL,
	"notes" text,
	"reconciled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_reconciliations_run_id_unique" UNIQUE("run_id")
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"period_month" date NOT NULL,
	"status" "payroll_run_status" DEFAULT 'draft' NOT NULL,
	"pay_date" date NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"working_days" integer NOT NULL,
	"notes" text,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"approval_request_id" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"approval_comment" text,
	"funded_at" timestamp with time zone,
	"disbursing_at" timestamp with time zone,
	"reconciled_by" uuid,
	"reconciled_at" timestamp with time zone,
	"published_by" uuid,
	"published_at" timestamp with time zone,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_settings" (
	"id" text PRIMARY KEY DEFAULT 'payroll' NOT NULL,
	"slip_title" text DEFAULT 'Salary Slip' NOT NULL,
	"footer_note" text NOT NULL,
	"signatory_name" text NOT NULL,
	"signatory_title" text NOT NULL,
	"signature_file_id" uuid,
	"stamp_file_id" uuid,
	"show" jsonb NOT NULL,
	"lop_basis" text DEFAULT 'working_days' NOT NULL,
	"rate_deviation_bps" integer DEFAULT 100 NOT NULL,
	"opening_float_minor" bigint DEFAULT 0 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "remittances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"sent_on" date NOT NULL,
	"usd_sent_minor" bigint NOT NULL,
	"usd_fees_minor" bigint DEFAULT 0 NOT NULL,
	"received_on" date NOT NULL,
	"pkr_received_minor" bigint NOT NULL,
	"pkr_fees_minor" bigint DEFAULT 0 NOT NULL,
	"effective_rate" numeric(20, 10) NOT NULL,
	"bank_reference" text NOT NULL,
	"purpose_code" text,
	"prc_number" text,
	"bank_quoted_rate" numeric(20, 10),
	"reference_rate" numeric(20, 10),
	"sender_label" text,
	"recipient_label" text,
	"proof_file_id" uuid NOT NULL,
	"notes" text,
	"recorded_by" uuid,
	"locked_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "salary_slips" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"period_month" date NOT NULL,
	"payslip_no" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"supersedes_id" uuid,
	"correction_reason" text,
	"net_minor" bigint NOT NULL,
	"gross_minor" bigint NOT NULL,
	"deductions_minor" bigint NOT NULL,
	"tax_minor" bigint DEFAULT 0 NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"snapshot" jsonb NOT NULL,
	"snapshot_sha256" text NOT NULL,
	"verify_code" text NOT NULL,
	"template_version" text NOT NULL,
	"issued_by" uuid,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"pdf_file_id" uuid,
	"pdf_sha256" text,
	"rendered_at" timestamp with time zone,
	"render_error" text,
	"render_attempts" integer DEFAULT 0 NOT NULL,
	"notified_at" timestamp with time zone,
	CONSTRAINT "salary_slips_payslip_no_unique" UNIQUE("payslip_no")
);
--> statement-breakpoint
CREATE TABLE "expense_categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_categories_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"description" text NOT NULL,
	"category_id" uuid NOT NULL,
	"vendor_id" uuid,
	"incurred_on" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"usd_amount_minor" bigint NOT NULL,
	"pkr_amount_minor" bigint NOT NULL,
	"fx_rate" numeric(20, 10) NOT NULL,
	"fx_rate_source" "fx_rate_source" NOT NULL,
	"payment_method" "expense_payment_method" NOT NULL,
	"team_id" uuid,
	"receipt_file_id" uuid,
	"notes" text,
	"status" "expense_status" DEFAULT 'recorded' NOT NULL,
	"approval_request_id" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_comment" text,
	"recurring_id" uuid,
	"recurring_period" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_settings" (
	"id" text PRIMARY KEY DEFAULT 'finance' NOT NULL,
	"approval_threshold_usd_minor" bigint DEFAULT 50000 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recurring_expenses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"description" text NOT NULL,
	"category_id" uuid NOT NULL,
	"vendor_id" uuid,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"payment_method" "expense_payment_method" DEFAULT 'card' NOT NULL,
	"team_id" uuid,
	"day_of_month" integer DEFAULT 1 NOT NULL,
	"start_month" date NOT NULL,
	"end_month" date,
	"notes" text,
	"paused_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"website" text,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendors_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "vault_secret_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"secret_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"envelope" jsonb NOT NULL,
	"kid" text NOT NULL,
	"last4" text NOT NULL,
	"fingerprint" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "vault_secrets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" "vault_secret_kind" NOT NULL,
	"provider" text NOT NULL,
	"project_id" uuid,
	"label" text NOT NULL,
	"status" "vault_secret_status" DEFAULT 'active' NOT NULL,
	"current_version" integer DEFAULT 1 NOT NULL,
	"last4" text NOT NULL,
	"fingerprint" text NOT NULL,
	"check_status" "vault_secret_check" DEFAULT 'unchecked' NOT NULL,
	"check_message" text,
	"checked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"use_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"rotated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_budget_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"monthly_budget_micros" bigint NOT NULL,
	"per_run_cap_micros" bigint NOT NULL,
	"warn_at_percent" integer DEFAULT 80 NOT NULL,
	"warned_for_month" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_model_prices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider" "ai_provider" NOT NULL,
	"model_id" text NOT NULL,
	"label" text NOT NULL,
	"input_per_mtok" bigint NOT NULL,
	"output_per_mtok" bigint NOT NULL,
	"cache_read_per_mtok" bigint NOT NULL,
	"cache_write_5m_per_mtok" bigint NOT NULL,
	"cache_write_1h_per_mtok" bigint NOT NULL,
	"context_window" integer DEFAULT 1000000 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_task_settings" (
	"task_key" text PRIMARY KEY NOT NULL,
	"provider" "ai_provider" DEFAULT 'anthropic' NOT NULL,
	"model" text NOT NULL,
	"effort" "ai_effort" DEFAULT 'medium' NOT NULL,
	"max_output_tokens" integer DEFAULT 32000 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_usage_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider" "ai_provider" NOT NULL,
	"model" text NOT NULL,
	"task_key" text NOT NULL,
	"project_id" uuid,
	"run_id" uuid,
	"step_key" text,
	"employee_id" uuid,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_5m_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_1h_tokens" integer DEFAULT 0 NOT NULL,
	"thinking_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"price_snapshot" jsonb NOT NULL,
	"outcome" "ai_call_outcome" DEFAULT 'ok' NOT NULL,
	"stop_reason" text,
	"latency_ms" integer,
	"provider_request_id" text,
	"month" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_contacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"email" text,
	"phone" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"industry" text,
	"website" text,
	"location" text,
	"status" "client_status" DEFAULT 'active' NOT NULL,
	"notes" text,
	"account_owner_id" uuid,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_members" (
	"project_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"role" "project_member_role" DEFAULT 'member' NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_members_project_id_employee_id_pk" PRIMARY KEY("project_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"type" "project_type" NOT NULL,
	"status" "project_status" DEFAULT 'intake' NOT NULL,
	"summary" text,
	"deadline" date,
	"owner_id" uuid NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "engine_chat_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"role" "engine_chat_role" NOT NULL,
	"author_id" uuid,
	"content" text NOT NULL,
	"status" "engine_chat_status" DEFAULT 'complete' NOT NULL,
	"run_id" uuid,
	"provider" text,
	"model" text,
	"reply_to_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "engine_run_events" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "engine_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"status" "engine_run_status" DEFAULT 'queued' NOT NULL,
	"requested_by" uuid,
	"input" jsonb NOT NULL,
	"cap_micros" bigint NOT NULL,
	"spent_micros" bigint DEFAULT 0 NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"current_step" text,
	"result" jsonb,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"cancelled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "engine_sources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "engine_source_kind" NOT NULL,
	"title" text NOT NULL,
	"file_id" uuid,
	"content_type" text NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"sha256" text,
	"connector_id" uuid,
	"status" "engine_source_status" DEFAULT 'pending' NOT NULL,
	"status_message" text,
	"extracted_text" text,
	"extraction" jsonb,
	"digest" jsonb,
	"digest_model" text,
	"note" text,
	"added_by" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "engine_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"label" text NOT NULL,
	"parent_keys" text[] DEFAULT '{}' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"status" "engine_step_status" DEFAULT 'pending' NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"input" jsonb NOT NULL,
	"output" jsonb,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"prompt_version" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "connector_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"probe_id" uuid NOT NULL,
	"connector_id" uuid NOT NULL,
	"method" text NOT NULL,
	"host" text NOT NULL,
	"path" text NOT NULL,
	"status" integer,
	"bytes" integer,
	"duration_ms" integer,
	"outcome" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connector_probes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"connector_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"run_id" uuid,
	"requested_by" uuid,
	"status" "connector_probe_status" DEFAULT 'queued' NOT NULL,
	"endpoints_found" integer DEFAULT 0 NOT NULL,
	"calls_made" integer DEFAULT 0 NOT NULL,
	"source_id" uuid,
	"error" text,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connectors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"base_url" text NOT NULL,
	"spec_path" text,
	"auth_type" "connector_auth" DEFAULT 'none' NOT NULL,
	"auth_name" text,
	"secret_id" uuid,
	"allowed_hosts" text[] DEFAULT '{}' NOT NULL,
	"allowed_methods" text[] DEFAULT '{"GET","HEAD"}' NOT NULL,
	"call_budget" integer DEFAULT 12 NOT NULL,
	"status" "connector_status" DEFAULT 'active' NOT NULL,
	"last_probe_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_baselines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"label" text NOT NULL,
	"content_hash" text NOT NULL,
	"change_request_id" uuid,
	"approved_by" uuid NOT NULL,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"gate_report" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_change_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"what_changed" text NOT NULL,
	"why" text NOT NULL,
	"requested_by_source" text NOT NULL,
	"requested_by_name" text NOT NULL,
	"requested_by_employee_id" uuid,
	"raised_by" uuid NOT NULL,
	"scope_impact" text DEFAULT 'minor' NOT NULL,
	"scope_impact_note" text DEFAULT '' NOT NULL,
	"timeline_impact_days" integer DEFAULT 0 NOT NULL,
	"timeline_impact_note" text DEFAULT '' NOT NULL,
	"price_impact_ref" text,
	"status" "spec_cr_status" DEFAULT 'proposed' NOT NULL,
	"base_baseline_id" uuid,
	"target_version_id" uuid,
	"result_baseline_id" uuid,
	"approval_request_id" uuid,
	"diff_stats" jsonb,
	"requirement_changes" jsonb,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"block_id" text NOT NULL,
	"thread_id" uuid,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"quote" text DEFAULT '' NOT NULL,
	"block_fingerprint" text DEFAULT '' NOT NULL,
	"created_on_label" text DEFAULT 'Draft' NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolved_on_label" text,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_document_members" (
	"document_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"role" text DEFAULT 'editor' NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spec_document_members_document_id_employee_id_pk" PRIMARY KEY("document_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "spec_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"project_name" text NOT NULL,
	"client_name" text,
	"doc_code" text NOT NULL,
	"kind" "spec_doc_kind" DEFAULT 'srs' NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"source_version_id" uuid,
	"current_baseline_id" uuid,
	"latest_version_no" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_drafts" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"body" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"rev" integer DEFAULT 1 NOT NULL,
	"base_version_id" uuid,
	"change_request_id" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_drift_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"change_request_id" uuid,
	"version_id" uuid,
	"baseline_id" uuid,
	"actor_id" uuid,
	"summary" text NOT NULL,
	"stats" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_req_counters" (
	"document_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"next_n" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "spec_req_counters_document_id_kind_pk" PRIMARY KEY("document_id","kind")
);
--> statement-breakpoint
CREATE TABLE "spec_req_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"req_key" text NOT NULL,
	"block_id" text NOT NULL,
	"kind" text NOT NULL,
	"allocated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_review_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"assigned_by" uuid NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"status" "spec_review_status" DEFAULT 'assigned' NOT NULL,
	"verdict" text,
	"summary" text DEFAULT '' NOT NULL,
	"approval_request_id" uuid,
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_review_marks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"assignment_id" uuid NOT NULL,
	"section_block_id" text NOT NULL,
	"status" text NOT NULL,
	"requirement_fit" boolean,
	"feasible" boolean,
	"note" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spec_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"label" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"state" "spec_version_state" DEFAULT 'saved' NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"body" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"parent_version_id" uuid,
	"change_request_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"baseline_no" integer,
	"baselined_at" timestamp with time zone,
	"baselined_by" uuid,
	"superseded_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "permission_overrides" ADD CONSTRAINT "permission_overrides_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_overrides" ADD CONSTRAINT "permission_overrides_granted_by_employees_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_overrides" ADD CONSTRAINT "permission_overrides_revoked_by_employees_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "view_as_sessions" ADD CONSTRAINT "view_as_sessions_impersonator_id_employees_id_fk" FOREIGN KEY ("impersonator_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "view_as_sessions" ADD CONSTRAINT "view_as_sessions_target_employee_id_employees_id_fk" FOREIGN KEY ("target_employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_id_employees_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_delegator_id_employees_id_fk" FOREIGN KEY ("delegator_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_delegate_id_employees_id_fk" FOREIGN KEY ("delegate_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requester_id_employees_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_request_id_approval_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."approval_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_decided_by_employees_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_decided_on_behalf_of_employees_id_fk" FOREIGN KEY ("decided_on_behalf_of") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allowed_emails" ADD CONSTRAINT "allowed_emails_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allowed_emails" ADD CONSTRAINT "allowed_emails_added_by_employees_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allowed_emails" ADD CONSTRAINT "allowed_emails_revoked_by_employees_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_template_items" ADD CONSTRAINT "checklist_template_items_template_id_checklist_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."checklist_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assets" ADD CONSTRAINT "employee_assets_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assets" ADD CONSTRAINT "employee_assets_issued_by_employees_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_checklist_items" ADD CONSTRAINT "employee_checklist_items_checklist_id_employee_checklists_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."employee_checklists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_checklist_items" ADD CONSTRAINT "employee_checklist_items_owner_id_employees_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_checklist_items" ADD CONSTRAINT "employee_checklist_items_asset_id_employee_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."employee_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_checklist_items" ADD CONSTRAINT "employee_checklist_items_completed_by_employees_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_checklists" ADD CONSTRAINT "employee_checklists_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_checklists" ADD CONSTRAINT "employee_checklists_template_id_checklist_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."checklist_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_checklists" ADD CONSTRAINT "employee_checklists_started_by_employees_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_uploaded_by_employees_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_removed_by_employees_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_work_schedules" ADD CONSTRAINT "employee_work_schedules_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_reporting_manager_id_employees_id_fk" FOREIGN KEY ("reporting_manager_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_reveal_requests" ADD CONSTRAINT "payout_reveal_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_reveal_requests" ADD CONSTRAINT "payout_reveal_requests_requested_by_employees_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_team_type_id_team_types_id_fk" FOREIGN KEY ("team_type_id") REFERENCES "public"."team_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_session_id_attendance_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_session_id_attendance_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_shift_template_id_shift_templates_id_fk" FOREIGN KEY ("shift_template_id") REFERENCES "public"."shift_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_session_id_attendance_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_shift_template_id_shift_templates_id_fk" FOREIGN KEY ("shift_template_id") REFERENCES "public"."shift_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_shift_template_id_shift_templates_id_fk" FOREIGN KEY ("shift_template_id") REFERENCES "public"."shift_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presence_current" ADD CONSTRAINT "presence_current_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presence_events" ADD CONSTRAINT "presence_events_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presence_leave_windows" ADD CONSTRAINT "presence_leave_windows_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_item_comments" ADD CONSTRAINT "action_item_comments_item_id_action_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."action_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_item_comments" ADD CONSTRAINT "action_item_comments_author_id_employees_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_item_events" ADD CONSTRAINT "action_item_events_item_id_action_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."action_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_item_events" ADD CONSTRAINT "action_item_events_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_item_links" ADD CONSTRAINT "action_item_links_item_id_action_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."action_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_item_links" ADD CONSTRAINT "action_item_links_created_by_id_employees_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_items" ADD CONSTRAINT "action_items_creator_id_employees_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_items" ADD CONSTRAINT "action_items_assignee_employee_id_employees_id_fk" FOREIGN KEY ("assignee_employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_items" ADD CONSTRAINT "action_items_assignee_team_id_teams_id_fk" FOREIGN KEY ("assignee_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_items" ADD CONSTRAINT "action_items_completed_by_id_employees_id_fk" FOREIGN KEY ("completed_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_items" ADD CONSTRAINT "action_items_deleted_by_id_employees_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eod_comments" ADD CONSTRAINT "eod_comments_report_id_eod_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."eod_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eod_comments" ADD CONSTRAINT "eod_comments_author_id_employees_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eod_items" ADD CONSTRAINT "eod_items_report_id_eod_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."eod_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eod_items" ADD CONSTRAINT "eod_items_action_item_id_action_items_id_fk" FOREIGN KEY ("action_item_id") REFERENCES "public"."action_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eod_items" ADD CONSTRAINT "eod_items_resolved_by_id_employees_id_fk" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eod_reports" ADD CONSTRAINT "eod_reports_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eod_reports" ADD CONSTRAINT "eod_reports_reviewed_by_id_employees_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_leave_type_id_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."leave_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_request_id_leave_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."leave_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_policy_id_leave_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."leave_policies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_leave_type_id_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."leave_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_leave_type_id_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."leave_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_policy_id_leave_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."leave_policies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_decided_by_employees_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_cancelled_by_employees_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_settings" ADD CONSTRAINT "leave_settings_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_holiday_calendars" ADD CONSTRAINT "employee_holiday_calendars_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_holiday_calendars" ADD CONSTRAINT "employee_holiday_calendars_calendar_id_holiday_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."holiday_calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_holiday_calendars" ADD CONSTRAINT "employee_holiday_calendars_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_calendar_id_holiday_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."holiday_calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_confirmed_by_employees_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compensation_lines" ADD CONSTRAINT "compensation_lines_record_id_compensation_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."compensation_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compensation_lines" ADD CONSTRAINT "compensation_lines_line_type_id_pay_line_types_id_fk" FOREIGN KEY ("line_type_id") REFERENCES "public"."pay_line_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compensation_records" ADD CONSTRAINT "compensation_records_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compensation_records" ADD CONSTRAINT "compensation_records_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursement_acks" ADD CONSTRAINT "disbursement_acks_disbursement_id_disbursements_id_fk" FOREIGN KEY ("disbursement_id") REFERENCES "public"."disbursements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursement_acks" ADD CONSTRAINT "disbursement_acks_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursement_acks" ADD CONSTRAINT "disbursement_acks_resolved_by_employees_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_item_id_payroll_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."payroll_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_remittance_id_remittances_id_fk" FOREIGN KEY ("remittance_id") REFERENCES "public"."remittances"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_recorded_by_employees_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_voided_by_employees_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_item_lines" ADD CONSTRAINT "payroll_item_lines_item_id_payroll_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."payroll_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_item_lines" ADD CONSTRAINT "payroll_item_lines_line_type_id_pay_line_types_id_fk" FOREIGN KEY ("line_type_id") REFERENCES "public"."pay_line_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_compensation_record_id_compensation_records_id_fk" FOREIGN KEY ("compensation_record_id") REFERENCES "public"."compensation_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_reconciliations" ADD CONSTRAINT "payroll_reconciliations_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_reconciliations" ADD CONSTRAINT "payroll_reconciliations_reconciled_by_employees_id_fk" FOREIGN KEY ("reconciled_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_prepared_by_employees_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_approved_by_employees_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_reconciled_by_employees_id_fk" FOREIGN KEY ("reconciled_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_published_by_employees_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_closed_by_employees_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remittances" ADD CONSTRAINT "remittances_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remittances" ADD CONSTRAINT "remittances_recorded_by_employees_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remittances" ADD CONSTRAINT "remittances_voided_by_employees_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_slips" ADD CONSTRAINT "salary_slips_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_slips" ADD CONSTRAINT "salary_slips_item_id_payroll_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."payroll_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_slips" ADD CONSTRAINT "salary_slips_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_slips" ADD CONSTRAINT "salary_slips_issued_by_employees_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_id_expense_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."expense_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_decided_by_employees_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_recurring_id_recurring_expenses_id_fk" FOREIGN KEY ("recurring_id") REFERENCES "public"."recurring_expenses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_expenses" ADD CONSTRAINT "recurring_expenses_category_id_expense_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."expense_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_expenses" ADD CONSTRAINT "recurring_expenses_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_expenses" ADD CONSTRAINT "recurring_expenses_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_expenses" ADD CONSTRAINT "recurring_expenses_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_secret_versions" ADD CONSTRAINT "vault_secret_versions_secret_id_vault_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."vault_secrets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_secret_versions" ADD CONSTRAINT "vault_secret_versions_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_secrets" ADD CONSTRAINT "vault_secrets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_secrets" ADD CONSTRAINT "vault_secrets_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_secrets" ADD CONSTRAINT "vault_secrets_revoked_by_employees_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_budget_settings" ADD CONSTRAINT "ai_budget_settings_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_model_prices" ADD CONSTRAINT "ai_model_prices_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_task_settings" ADD CONSTRAINT "ai_task_settings_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_contacts" ADD CONSTRAINT "client_contacts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_account_owner_id_employees_id_fk" FOREIGN KEY ("account_owner_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_added_by_employees_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_employees_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_chat_messages" ADD CONSTRAINT "engine_chat_messages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_chat_messages" ADD CONSTRAINT "engine_chat_messages_author_id_employees_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_run_events" ADD CONSTRAINT "engine_run_events_run_id_engine_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."engine_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_runs" ADD CONSTRAINT "engine_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_runs" ADD CONSTRAINT "engine_runs_requested_by_employees_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_runs" ADD CONSTRAINT "engine_runs_cancelled_by_employees_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_sources" ADD CONSTRAINT "engine_sources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_sources" ADD CONSTRAINT "engine_sources_added_by_employees_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_sources" ADD CONSTRAINT "engine_sources_deleted_by_employees_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_steps" ADD CONSTRAINT "engine_steps_run_id_engine_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."engine_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_calls" ADD CONSTRAINT "connector_calls_probe_id_connector_probes_id_fk" FOREIGN KEY ("probe_id") REFERENCES "public"."connector_probes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_probes" ADD CONSTRAINT "connector_probes_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_probes" ADD CONSTRAINT "connector_probes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_probes" ADD CONSTRAINT "connector_probes_requested_by_employees_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_secret_id_vault_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."vault_secrets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_baselines" ADD CONSTRAINT "spec_baselines_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_baselines" ADD CONSTRAINT "spec_baselines_version_id_spec_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."spec_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_baselines" ADD CONSTRAINT "spec_baselines_approved_by_employees_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_change_requests" ADD CONSTRAINT "spec_change_requests_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_change_requests" ADD CONSTRAINT "spec_change_requests_requested_by_employee_id_employees_id_fk" FOREIGN KEY ("requested_by_employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_change_requests" ADD CONSTRAINT "spec_change_requests_raised_by_employees_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_change_requests" ADD CONSTRAINT "spec_change_requests_base_baseline_id_spec_baselines_id_fk" FOREIGN KEY ("base_baseline_id") REFERENCES "public"."spec_baselines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_change_requests" ADD CONSTRAINT "spec_change_requests_target_version_id_spec_versions_id_fk" FOREIGN KEY ("target_version_id") REFERENCES "public"."spec_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_change_requests" ADD CONSTRAINT "spec_change_requests_result_baseline_id_spec_baselines_id_fk" FOREIGN KEY ("result_baseline_id") REFERENCES "public"."spec_baselines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_change_requests" ADD CONSTRAINT "spec_change_requests_decided_by_employees_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_comments" ADD CONSTRAINT "spec_comments_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_comments" ADD CONSTRAINT "spec_comments_author_id_employees_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_comments" ADD CONSTRAINT "spec_comments_resolved_by_employees_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_document_members" ADD CONSTRAINT "spec_document_members_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_document_members" ADD CONSTRAINT "spec_document_members_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_document_members" ADD CONSTRAINT "spec_document_members_added_by_employees_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_documents" ADD CONSTRAINT "spec_documents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_documents" ADD CONSTRAINT "spec_documents_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_drafts" ADD CONSTRAINT "spec_drafts_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_drafts" ADD CONSTRAINT "spec_drafts_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_drift_events" ADD CONSTRAINT "spec_drift_events_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_drift_events" ADD CONSTRAINT "spec_drift_events_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_req_counters" ADD CONSTRAINT "spec_req_counters_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_req_keys" ADD CONSTRAINT "spec_req_keys_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_req_keys" ADD CONSTRAINT "spec_req_keys_allocated_by_employees_id_fk" FOREIGN KEY ("allocated_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_review_assignments" ADD CONSTRAINT "spec_review_assignments_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_review_assignments" ADD CONSTRAINT "spec_review_assignments_version_id_spec_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."spec_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_review_assignments" ADD CONSTRAINT "spec_review_assignments_reviewer_id_employees_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_review_assignments" ADD CONSTRAINT "spec_review_assignments_assigned_by_employees_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_review_marks" ADD CONSTRAINT "spec_review_marks_assignment_id_spec_review_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."spec_review_assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_versions" ADD CONSTRAINT "spec_versions_document_id_spec_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."spec_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_versions" ADD CONSTRAINT "spec_versions_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_versions" ADD CONSTRAINT "spec_versions_baselined_by_employees_id_fk" FOREIGN KEY ("baselined_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_occurred_idx" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_log_actor_idx" ON "audit_log" USING btree ("actor_employee_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_log_action_idx" ON "audit_log" USING btree ("action");--> statement-breakpoint
CREATE UNIQUE INDEX "permission_overrides_active_uq" ON "permission_overrides" USING btree ("employee_id","permission") WHERE "permission_overrides"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "view_as_active_uq" ON "view_as_sessions" USING btree ("session_id") WHERE "view_as_sessions"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "view_as_impersonator_idx" ON "view_as_sessions" USING btree ("impersonator_id");--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("dispatched_at","available_at");--> statement-breakpoint
CREATE INDEX "files_owner_idx" ON "files" USING btree ("owner_kind","owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_prefs_uq" ON "notification_preferences" USING btree ("employee_id","category");--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_unread_idx" ON "notifications" USING btree ("recipient_id") WHERE "notifications"."read_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_dedupe_uq" ON "notifications" USING btree ("recipient_id","dedupe_key") WHERE "notifications"."dedupe_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "approval_delegations_delegate_idx" ON "approval_delegations" USING btree ("delegate_id");--> statement-breakpoint
CREATE INDEX "approval_requests_status_idx" ON "approval_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "approval_requests_subject_idx" ON "approval_requests" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_requests_pending_subject_uq" ON "approval_requests" USING btree ("type","subject_id") WHERE "approval_requests"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "approval_steps_request_idx_uq" ON "approval_steps" USING btree ("request_id","step_index");--> statement-breakpoint
CREATE INDEX "accounts_user_idx" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "accounts_provider_account_idx" ON "accounts" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sign_in_attempts_created_idx" ON "sign_in_attempts" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "allowed_emails_active_email_uq" ON "allowed_emails" USING btree ("email") WHERE "allowed_emails"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "checklist_template_items_tpl_idx" ON "checklist_template_items" USING btree ("template_id");--> statement-breakpoint
CREATE INDEX "employee_assets_employee_idx" ON "employee_assets" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "employee_checklist_items_checklist_idx" ON "employee_checklist_items" USING btree ("checklist_id");--> statement-breakpoint
CREATE INDEX "employee_checklist_items_owner_idx" ON "employee_checklist_items" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "employee_checklists_employee_idx" ON "employee_checklists" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employee_checklists_open_uq" ON "employee_checklists" USING btree ("employee_id","kind") WHERE "employee_checklists"."status" = 'open';--> statement-breakpoint
CREATE INDEX "employee_documents_employee_idx" ON "employee_documents" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "employees_status_idx" ON "employees" USING btree ("status");--> statement-breakpoint
CREATE INDEX "employees_manager_idx" ON "employees" USING btree ("reporting_manager_id");--> statement-breakpoint
CREATE INDEX "payout_reveal_requests_requester_idx" ON "payout_reveal_requests" USING btree ("requested_by","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "team_memberships_active_uq" ON "team_memberships" USING btree ("team_id","employee_id") WHERE "team_memberships"."left_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "team_memberships_one_primary_uq" ON "team_memberships" USING btree ("employee_id") WHERE "team_memberships"."is_primary" AND "team_memberships"."left_at" IS NULL;--> statement-breakpoint
CREATE INDEX "team_memberships_employee_idx" ON "team_memberships" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_one_open_break_uq" ON "attendance_breaks" USING btree ("session_id") WHERE "attendance_breaks"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "attendance_breaks_session_idx" ON "attendance_breaks" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "attendance_corrections_employee_idx" ON "attendance_corrections" USING btree ("employee_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_corrections_one_pending_per_session_uq" ON "attendance_corrections" USING btree ("session_id") WHERE "attendance_corrections"."status" = 'pending' AND "attendance_corrections"."session_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "attendance_events_employee_at_idx" ON "attendance_events" USING btree ("employee_id","at");--> statement-breakpoint
CREATE INDEX "attendance_events_session_idx" ON "attendance_events" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_one_open_session_uq" ON "attendance_sessions" USING btree ("employee_id") WHERE "attendance_sessions"."status" = 'open';--> statement-breakpoint
CREATE INDEX "attendance_sessions_employee_date_idx" ON "attendance_sessions" USING btree ("employee_id","work_date");--> statement-breakpoint
CREATE INDEX "attendance_sessions_date_idx" ON "attendance_sessions" USING btree ("work_date");--> statement-breakpoint
CREATE INDEX "shift_assignments_employee_idx" ON "shift_assignments" USING btree ("employee_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "shift_templates_name_uq" ON "shift_templates" USING btree ("name") WHERE "shift_templates"."archived_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "shift_templates_one_default_uq" ON "shift_templates" USING btree ("is_default") WHERE "shift_templates"."is_default" AND "shift_templates"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "presence_events_employee_at_idx" ON "presence_events" USING btree ("employee_id","at");--> statement-breakpoint
CREATE INDEX "presence_leave_windows_employee_idx" ON "presence_leave_windows" USING btree ("employee_id","from_date","to_date");--> statement-breakpoint
CREATE UNIQUE INDEX "presence_leave_windows_ref_uq" ON "presence_leave_windows" USING btree ("ref_type","ref_id") WHERE "presence_leave_windows"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "action_item_comments_item_idx" ON "action_item_comments" USING btree ("item_id","created_at");--> statement-breakpoint
CREATE INDEX "action_item_events_item_idx" ON "action_item_events" USING btree ("item_id","at");--> statement-breakpoint
CREATE INDEX "action_item_events_actor_at_idx" ON "action_item_events" USING btree ("actor_id","at");--> statement-breakpoint
CREATE INDEX "action_item_links_item_idx" ON "action_item_links" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "action_item_links_target_idx" ON "action_item_links" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "action_items_assignee_idx" ON "action_items" USING btree ("assignee_employee_id","status") WHERE "action_items"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "action_items_team_idx" ON "action_items" USING btree ("assignee_team_id","status") WHERE "action_items"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "action_items_creator_idx" ON "action_items" USING btree ("creator_id") WHERE "action_items"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "action_items_due_idx" ON "action_items" USING btree ("due_date") WHERE "action_items"."deleted_at" IS NULL AND "action_items"."status" <> 'done';--> statement-breakpoint
CREATE INDEX "eod_comments_report_idx" ON "eod_comments" USING btree ("report_id","created_at");--> statement-breakpoint
CREATE INDEX "eod_items_report_idx" ON "eod_items" USING btree ("report_id","kind","position");--> statement-breakpoint
CREATE INDEX "eod_items_open_blockers_idx" ON "eod_items" USING btree ("report_id") WHERE "eod_items"."kind" = 'blocker' AND "eod_items"."resolved_at" IS NULL;--> statement-breakpoint
CREATE INDEX "eod_items_action_item_idx" ON "eod_items" USING btree ("action_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "eod_reports_employee_date_uq" ON "eod_reports" USING btree ("employee_id","work_date");--> statement-breakpoint
CREATE INDEX "eod_reports_date_idx" ON "eod_reports" USING btree ("work_date","status");--> statement-breakpoint
CREATE INDEX "leave_ledger_balance_idx" ON "leave_ledger" USING btree ("employee_id","leave_type_id");--> statement-breakpoint
CREATE INDEX "leave_ledger_request_idx" ON "leave_ledger" USING btree ("request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_policies_type_version_uq" ON "leave_policies" USING btree ("leave_type_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_policies_one_open_uq" ON "leave_policies" USING btree ("leave_type_id") WHERE "leave_policies"."effective_to" IS NULL;--> statement-breakpoint
CREATE INDEX "leave_requests_employee_idx" ON "leave_requests" USING btree ("employee_id","start_date");--> statement-breakpoint
CREATE INDEX "leave_requests_dates_idx" ON "leave_requests" USING btree ("start_date","end_date");--> statement-breakpoint
CREATE INDEX "leave_requests_status_idx" ON "leave_requests" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "holiday_calendars_one_default_uq" ON "holiday_calendars" USING btree ("is_default") WHERE "holiday_calendars"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "holidays_calendar_date_name_uq" ON "holidays" USING btree ("calendar_id","date","name");--> statement-breakpoint
CREATE INDEX "holidays_calendar_date_idx" ON "holidays" USING btree ("calendar_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "compensation_lines_uq" ON "compensation_lines" USING btree ("record_id","line_type_id");--> statement-breakpoint
CREATE INDEX "compensation_records_emp_idx" ON "compensation_records" USING btree ("employee_id","effective_from");--> statement-breakpoint
CREATE INDEX "disbursement_acks_disb_idx" ON "disbursement_acks" USING btree ("disbursement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "disbursements_item_active_uq" ON "disbursements" USING btree ("item_id") WHERE "disbursements"."voided_at" IS NULL;--> statement-breakpoint
CREATE INDEX "disbursements_run_idx" ON "disbursements" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "disbursements_emp_idx" ON "disbursements" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "pay_line_types_kind_idx" ON "pay_line_types" USING btree ("kind","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_item_lines_uq" ON "payroll_item_lines" USING btree ("item_id","line_type_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_items_run_emp_uq" ON "payroll_items" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE INDEX "payroll_items_emp_idx" ON "payroll_items" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_period_uq" ON "payroll_runs" USING btree ("period_month");--> statement-breakpoint
CREATE INDEX "payroll_runs_status_idx" ON "payroll_runs" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "remittances_run_active_uq" ON "remittances" USING btree ("run_id") WHERE "remittances"."voided_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "salary_slips_item_rev_uq" ON "salary_slips" USING btree ("item_id","revision");--> statement-breakpoint
CREATE INDEX "salary_slips_emp_idx" ON "salary_slips" USING btree ("employee_id","period_month");--> statement-breakpoint
CREATE INDEX "salary_slips_run_idx" ON "salary_slips" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "expenses_incurred_idx" ON "expenses" USING btree ("incurred_on");--> statement-breakpoint
CREATE INDEX "expenses_category_idx" ON "expenses" USING btree ("category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_recurring_period_uq" ON "expenses" USING btree ("recurring_id","recurring_period") WHERE "expenses"."recurring_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "vault_secret_versions_uq" ON "vault_secret_versions" USING btree ("secret_id","version");--> statement-breakpoint
CREATE INDEX "vault_secrets_project_idx" ON "vault_secrets" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "vault_secrets_kind_idx" ON "vault_secrets" USING btree ("kind","status");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_model_prices_uq" ON "ai_model_prices" USING btree ("provider","model_id");--> statement-breakpoint
CREATE INDEX "ai_usage_month_idx" ON "ai_usage_events" USING btree ("month");--> statement-breakpoint
CREATE INDEX "ai_usage_project_idx" ON "ai_usage_events" USING btree ("project_id","month");--> statement-breakpoint
CREATE INDEX "ai_usage_run_idx" ON "ai_usage_events" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "client_contacts_client_idx" ON "client_contacts" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clients_name_uq" ON "clients" USING btree ("name");--> statement-breakpoint
CREATE INDEX "clients_status_idx" ON "clients" USING btree ("status");--> statement-breakpoint
CREATE INDEX "project_members_employee_idx" ON "project_members" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_code_uq" ON "projects" USING btree ("code");--> statement-breakpoint
CREATE INDEX "projects_client_idx" ON "projects" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "projects_owner_idx" ON "projects" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "projects_status_idx" ON "projects" USING btree ("status");--> statement-breakpoint
CREATE INDEX "engine_chat_project_idx" ON "engine_chat_messages" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "engine_run_events_run_idx" ON "engine_run_events" USING btree ("run_id","seq");--> statement-breakpoint
CREATE INDEX "engine_runs_project_idx" ON "engine_runs" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "engine_runs_status_idx" ON "engine_runs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "engine_sources_project_idx" ON "engine_sources" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "engine_steps_uq" ON "engine_steps" USING btree ("run_id","step_key");--> statement-breakpoint
CREATE INDEX "connector_calls_probe_idx" ON "connector_calls" USING btree ("probe_id");--> statement-breakpoint
CREATE INDEX "connector_probes_connector_idx" ON "connector_probes" USING btree ("connector_id","created_at");--> statement-breakpoint
CREATE INDEX "connectors_project_idx" ON "connectors" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spec_baselines_doc_number_uq" ON "spec_baselines" USING btree ("document_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "spec_baselines_version_uq" ON "spec_baselines" USING btree ("version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spec_change_requests_doc_number_uq" ON "spec_change_requests" USING btree ("document_id","number");--> statement-breakpoint
CREATE INDEX "spec_change_requests_doc_status_idx" ON "spec_change_requests" USING btree ("document_id","status");--> statement-breakpoint
CREATE INDEX "spec_comments_doc_block_idx" ON "spec_comments" USING btree ("document_id","block_id");--> statement-breakpoint
CREATE INDEX "spec_comments_thread_idx" ON "spec_comments" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "spec_document_members_employee_idx" ON "spec_document_members" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "spec_documents_project_idx" ON "spec_documents" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "spec_documents_created_by_idx" ON "spec_documents" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "spec_drift_events_doc_idx" ON "spec_drift_events" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "spec_req_keys_doc_key_uq" ON "spec_req_keys" USING btree ("document_id","req_key");--> statement-breakpoint
CREATE UNIQUE INDEX "spec_req_keys_doc_block_kind_uq" ON "spec_req_keys" USING btree ("document_id","block_id","kind");--> statement-breakpoint
CREATE INDEX "spec_review_assignments_reviewer_idx" ON "spec_review_assignments" USING btree ("reviewer_id","status");--> statement-breakpoint
CREATE INDEX "spec_review_assignments_doc_idx" ON "spec_review_assignments" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spec_review_assignments_open_uq" ON "spec_review_assignments" USING btree ("version_id","reviewer_id") WHERE "spec_review_assignments"."status" in ('assigned', 'in_progress');--> statement-breakpoint
CREATE UNIQUE INDEX "spec_review_marks_uq" ON "spec_review_marks" USING btree ("assignment_id","section_block_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spec_versions_doc_no_uq" ON "spec_versions" USING btree ("document_id","version_no");--> statement-breakpoint
CREATE INDEX "spec_versions_doc_state_idx" ON "spec_versions" USING btree ("document_id","state");