CREATE TABLE "render_diagram_cache" (
	"hash" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"svg" text,
	"png" "bytea",
	"width" integer,
	"height" integer,
	"error" text,
	"renderer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."addon_prices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"label" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"amount_minor" bigint NOT NULL,
	"unit" text DEFAULT 'fixed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."client_cost_estimates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item" text NOT NULL,
	"amount_minor" bigint,
	"cost_note" text DEFAULT '' NOT NULL,
	"cadence" text DEFAULT 'monthly' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."commercial_terms" (
	"proposal_id" uuid PRIMARY KEY NOT NULL,
	"pricing_ref" text NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"payment_due_days" integer,
	"late_payment_suspend_days" integer,
	"deposit_non_refundable" boolean DEFAULT false NOT NULL,
	"delay_penalty_per_day_minor" bigint,
	"delay_penalty_cap_bp" integer,
	"note" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."inclusions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."price_validity" (
	"proposal_id" uuid PRIMARY KEY NOT NULL,
	"valid_until" date,
	"addon_validity_months" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."support_inclusions" (
	"proposal_id" uuid PRIMARY KEY NOT NULL,
	"free_period_days" integer,
	"free_fix_hundredth_hours" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing"."support_rates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"service" text NOT NULL,
	"response" text DEFAULT '' NOT NULL,
	"rate_minor" bigint,
	"unit" text DEFAULT 'per_incident' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "export_artifacts" ALTER COLUMN "template_version" SET DEFAULT 3;--> statement-breakpoint
ALTER TABLE "brand_kits" ADD COLUMN "time_zone" text DEFAULT 'America/New_York' NOT NULL;--> statement-breakpoint
CREATE INDEX "addon_prices_proposal_idx" ON "pricing"."addon_prices" USING btree ("proposal_id","position");--> statement-breakpoint
CREATE INDEX "client_cost_estimates_proposal_idx" ON "pricing"."client_cost_estimates" USING btree ("proposal_id","position");--> statement-breakpoint
CREATE INDEX "inclusions_proposal_idx" ON "pricing"."inclusions" USING btree ("proposal_id","kind","position");--> statement-breakpoint
CREATE INDEX "support_rates_proposal_idx" ON "pricing"."support_rates" USING btree ("proposal_id","position");