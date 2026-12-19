ALTER TABLE "employees" ADD COLUMN "work_name" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "legal_name_needs_review" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "owner_employee_id" uuid;--> statement-breakpoint
-- Keep pseudonyms that lived only in display_name before work_name existed (BUILD-CONTRACT §9):
-- display_name is derived from work_name from now on, so copy any custom display name over.
UPDATE "employees" SET "work_name" = btrim("display_name") WHERE "work_name" IS NULL AND lower(regexp_replace(btrim("display_name"), '\s+', ' ', 'g')) <> lower(regexp_replace(btrim("first_name" || ' ' || "last_name"), '\s+', ' ', 'g'));