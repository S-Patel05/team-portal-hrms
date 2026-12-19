DROP INDEX "export_artifacts_cache_uq";--> statement-breakpoint
ALTER TABLE "export_artifacts" ALTER COLUMN "template_version" SET DEFAULT 4;--> statement-breakpoint
ALTER TABLE "export_artifacts" ADD COLUMN "signed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "brand_kits" ADD COLUMN "signed_copy_issuer_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "export_artifacts_cache_uq" ON "export_artifacts" USING btree ("version_id","format","audience","kit_id","template_version","signed") WHERE "export_artifacts"."baselined" and "export_artifacts"."status" <> 'failed' and not "export_artifacts"."includes_pricing";