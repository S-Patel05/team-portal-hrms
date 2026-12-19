CREATE TYPE "public"."fin_account_kind" AS ENUM('bank', 'wallet', 'card', 'cash');--> statement-breakpoint
CREATE TYPE "public"."fin_bill_status" AS ENUM('open', 'paid', 'void');--> statement-breakpoint
CREATE TYPE "public"."fin_category_kind" AS ENUM('income', 'expense');--> statement-breakpoint
CREATE TYPE "public"."fin_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TYPE "public"."fin_invoice_kind" AS ENUM('one_off', 'milestone', 'retainer');--> statement-breakpoint
CREATE TYPE "public"."fin_invoice_status" AS ENUM('draft', 'open', 'paid', 'written_off', 'void');--> statement-breakpoint
CREATE TYPE "public"."fin_retainer_cadence" AS ENUM('monthly', 'quarterly', 'annual');--> statement-breakpoint
CREATE TYPE "public"."fin_retainer_status" AS ENUM('active', 'paused', 'ended');--> statement-breakpoint
CREATE TYPE "public"."fin_statement_line_status" AS ENUM('unmatched', 'matched', 'ignored', 'created');--> statement-breakpoint
CREATE TYPE "public"."fin_txn_kind" AS ENUM('income', 'expense', 'transfer', 'adjustment');--> statement-breakpoint
CREATE TYPE "public"."fin_txn_source" AS ENUM('manual', 'expense', 'invoice_payment', 'bill_payment', 'payroll_remittance', 'payroll_remittance_fee', 'payroll_disbursement', 'statement');--> statement-breakpoint
CREATE TABLE "fin_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" "fin_account_kind" NOT NULL,
	"currency" char(3) NOT NULL,
	"institution" text,
	"country" text,
	"last4" text,
	"opening_balance_minor" bigint DEFAULT 0 NOT NULL,
	"opening_date" date NOT NULL,
	"reconciled_through" date,
	"reconciled_balance_minor" bigint,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_bills" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vendor_id" uuid,
	"payee" text NOT NULL,
	"description" text NOT NULL,
	"category_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"bill_date" date NOT NULL,
	"due_on" date NOT NULL,
	"status" "fin_bill_status" DEFAULT 'open' NOT NULL,
	"client_id" uuid,
	"project_id" uuid,
	"attachment_file_id" uuid,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" "fin_category_kind" NOT NULL,
	"description" text,
	"system" boolean DEFAULT false NOT NULL,
	"monthly_budget_usd_minor" bigint,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_invoices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"proposal_id" uuid,
	"retainer_id" uuid,
	"period_start" date,
	"kind" "fin_invoice_kind" NOT NULL,
	"title" text NOT NULL,
	"currency" char(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"status" "fin_invoice_status" DEFAULT 'open' NOT NULL,
	"written_off_minor" bigint DEFAULT 0 NOT NULL,
	"write_off_reason" text,
	"last_reminder_on" date,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_retainers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"title" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"cadence" "fin_retainer_cadence" NOT NULL,
	"start_on" date NOT NULL,
	"end_on" date,
	"payment_terms_days" integer DEFAULT 15 NOT NULL,
	"renewal_notice_days" integer DEFAULT 30 NOT NULL,
	"status" "fin_retainer_status" DEFAULT 'active' NOT NULL,
	"renewal_alerted_for" date,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_statement_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"duplicate_count" integer DEFAULT 0 NOT NULL,
	"imported_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_statement_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"import_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"posted_on" date NOT NULL,
	"description" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"reference" text,
	"fingerprint" text NOT NULL,
	"status" "fin_statement_line_status" DEFAULT 'unmatched' NOT NULL,
	"transaction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_transaction_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"transaction_id" uuid NOT NULL,
	"action" text NOT NULL,
	"changed_by" uuid,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"direction" "fin_direction" NOT NULL,
	"kind" "fin_txn_kind" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"usd_amount_minor" bigint NOT NULL,
	"fx_rate" numeric(20, 10) NOT NULL,
	"occurred_on" date NOT NULL,
	"description" text NOT NULL,
	"counterparty" text,
	"category_id" uuid,
	"client_id" uuid,
	"project_id" uuid,
	"vendor_id" uuid,
	"invoice_id" uuid,
	"bill_id" uuid,
	"transfer_group_id" uuid,
	"fee_minor" bigint DEFAULT 0 NOT NULL,
	"source" "fin_txn_source" DEFAULT 'manual' NOT NULL,
	"source_id" uuid,
	"attachment_file_id" uuid,
	"notes" text,
	"reconciled_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "tax_note" text;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD COLUMN "payroll_usd_account_id" uuid;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD COLUMN "payroll_pkr_account_id" uuid;--> statement-breakpoint
ALTER TABLE "fin_accounts" ADD CONSTRAINT "fin_accounts_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_bills" ADD CONSTRAINT "fin_bills_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_bills" ADD CONSTRAINT "fin_bills_category_id_fin_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."fin_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_bills" ADD CONSTRAINT "fin_bills_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_bills" ADD CONSTRAINT "fin_bills_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_bills" ADD CONSTRAINT "fin_bills_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_invoices" ADD CONSTRAINT "fin_invoices_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_invoices" ADD CONSTRAINT "fin_invoices_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_invoices" ADD CONSTRAINT "fin_invoices_retainer_id_fin_retainers_id_fk" FOREIGN KEY ("retainer_id") REFERENCES "public"."fin_retainers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_invoices" ADD CONSTRAINT "fin_invoices_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_retainers" ADD CONSTRAINT "fin_retainers_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_retainers" ADD CONSTRAINT "fin_retainers_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_retainers" ADD CONSTRAINT "fin_retainers_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_statement_imports" ADD CONSTRAINT "fin_statement_imports_account_id_fin_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."fin_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_statement_imports" ADD CONSTRAINT "fin_statement_imports_imported_by_employees_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_statement_lines" ADD CONSTRAINT "fin_statement_lines_import_id_fin_statement_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."fin_statement_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_statement_lines" ADD CONSTRAINT "fin_statement_lines_account_id_fin_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."fin_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_statement_lines" ADD CONSTRAINT "fin_statement_lines_transaction_id_fin_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."fin_transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transaction_history" ADD CONSTRAINT "fin_transaction_history_transaction_id_fin_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."fin_transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transaction_history" ADD CONSTRAINT "fin_transaction_history_changed_by_employees_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_account_id_fin_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."fin_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_category_id_fin_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."fin_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_invoice_id_fin_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."fin_invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_bill_id_fin_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."fin_bills"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_deleted_by_employees_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_updated_by_employees_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fin_accounts_name_uq" ON "fin_accounts" USING btree ("name");--> statement-breakpoint
CREATE INDEX "fin_bills_due_idx" ON "fin_bills" USING btree ("due_on");--> statement-breakpoint
CREATE UNIQUE INDEX "fin_categories_kind_name_uq" ON "fin_categories" USING btree ("kind","name");--> statement-breakpoint
CREATE UNIQUE INDEX "fin_invoices_number_uq" ON "fin_invoices" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "fin_invoices_retainer_period_uq" ON "fin_invoices" USING btree ("retainer_id","period_start") WHERE "fin_invoices"."retainer_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "fin_invoices_client_idx" ON "fin_invoices" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "fin_invoices_due_idx" ON "fin_invoices" USING btree ("due_on");--> statement-breakpoint
CREATE INDEX "fin_retainers_client_idx" ON "fin_retainers" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fin_statement_lines_fp_uq" ON "fin_statement_lines" USING btree ("account_id","fingerprint");--> statement-breakpoint
CREATE INDEX "fin_statement_lines_account_idx" ON "fin_statement_lines" USING btree ("account_id","posted_on");--> statement-breakpoint
CREATE INDEX "fin_txn_history_txn_idx" ON "fin_transaction_history" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "fin_txn_account_idx" ON "fin_transactions" USING btree ("account_id","occurred_on");--> statement-breakpoint
CREATE INDEX "fin_txn_occurred_idx" ON "fin_transactions" USING btree ("occurred_on");--> statement-breakpoint
CREATE INDEX "fin_txn_invoice_idx" ON "fin_transactions" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "fin_txn_bill_idx" ON "fin_transactions" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "fin_txn_transfer_idx" ON "fin_transactions" USING btree ("transfer_group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fin_txn_source_uq" ON "fin_transactions" USING btree ("source","source_id","direction") WHERE "fin_transactions"."source_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_account_id_fin_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."fin_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_payroll_usd_account_id_fin_accounts_id_fk" FOREIGN KEY ("payroll_usd_account_id") REFERENCES "public"."fin_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_payroll_pkr_account_id_fin_accounts_id_fk" FOREIGN KEY ("payroll_pkr_account_id") REFERENCES "public"."fin_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- FINX-01: recurring costs now generate only for a Super Admin owner; hand templates kept by anyone else to the first active Super Admin so they keep running.
UPDATE "recurring_expenses" SET "created_by" = (SELECT "id" FROM "employees" WHERE "role" = 'super_admin' AND "status" = 'active' ORDER BY "employee_code" LIMIT 1) WHERE "created_by" IS NULL OR "created_by" NOT IN (SELECT "id" FROM "employees" WHERE "role" = 'super_admin');
