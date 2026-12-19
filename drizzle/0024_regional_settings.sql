ALTER TABLE "company_settings" ALTER COLUMN "primary_timezone" SET DEFAULT 'America/New_York';--> statement-breakpoint
ALTER TABLE "company_settings" ALTER COLUMN "secondary_timezone" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "company_settings" ALTER COLUMN "secondary_timezone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "base_currency" char(3) DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "payout_currency" char(3);--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "payout_currency" char(3);--> statement-breakpoint
-- Runs recorded before this migration were always paid out in PKR (the only payout currency the
-- earlier release supported); freeze that fact on each existing run before the column is required.
UPDATE "payroll_runs" SET "payout_currency" = 'PKR' WHERE "payout_currency" IS NULL;--> statement-breakpoint
ALTER TABLE "payroll_runs" ALTER COLUMN "payout_currency" SET NOT NULL;--> statement-breakpoint
-- An existing install that already ran payroll keeps paying out in that currency.
UPDATE "company_settings" SET "payout_currency" = 'PKR' WHERE "payout_currency" IS NULL AND EXISTS (SELECT 1 FROM "payroll_runs");--> statement-breakpoint
-- Payment rails named generically (were Pakistan-specific: IBFT, Raast, RTGS, Wise).
ALTER TYPE "public"."disbursement_rail" RENAME VALUE 'ibft' TO 'bank_transfer';--> statement-breakpoint
ALTER TYPE "public"."disbursement_rail" RENAME VALUE 'raast' TO 'instant';--> statement-breakpoint
ALTER TYPE "public"."disbursement_rail" RENAME VALUE 'rtgs' TO 'wire';--> statement-breakpoint
ALTER TYPE "public"."disbursement_rail" RENAME VALUE 'wise' TO 'money_transfer';--> statement-breakpoint
-- Column defaults no longer assume one country (the app always sets these explicitly).
ALTER TABLE "employees" ALTER COLUMN "timezone" SET DEFAULT 'America/New_York';--> statement-breakpoint
ALTER TABLE "holiday_calendars" ALTER COLUMN "timezone" SET DEFAULT 'America/New_York';--> statement-breakpoint
ALTER TABLE "payroll_reconciliations" ALTER COLUMN "currency" DROP DEFAULT;
