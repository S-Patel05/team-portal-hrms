-- Client document setup (user decision 2026-11-24: Brief vs Proposal, versions optional, pricing optional,
-- professional names). Existing rows are proposals with 2-3 priced versions and hand-typed names, so the
-- column defaults describe them exactly: doc_kind 'proposal', versions_mode 'multiple', include_pricing true,
-- naming_preset 'custom'.
ALTER TABLE "proposals" ADD COLUMN "doc_kind" text DEFAULT 'proposal' NOT NULL;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "versions_mode" text DEFAULT 'multiple' NOT NULL;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "include_pricing" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "naming_preset" text DEFAULT 'custom' NOT NULL;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_doc_kind_ck" CHECK ("proposals"."doc_kind" in ('brief', 'proposal'));--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_versions_mode_ck" CHECK ("proposals"."versions_mode" in ('single', 'multiple'));--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_naming_preset_ck" CHECK ("proposals"."naming_preset" in ('essential', 'foundation', 'launch', 'outcome', 'basic_pro_max', 'custom'));