ALTER TABLE "company_settings" ADD COLUMN "time_zones" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- The primary + optional secondary zone become the first entries of the ordered list: the primary
-- is the company default, and both stay on the top-bar clock as before.
UPDATE "company_settings"
   SET "time_zones" = jsonb_build_array(jsonb_build_object('id', "primary_timezone", 'label', NULL, 'clock', true, 'isDefault', true))
     || CASE
          WHEN "secondary_timezone" IS NOT NULL AND "secondary_timezone" <> '' AND "secondary_timezone" <> "primary_timezone"
          THEN jsonb_build_array(jsonb_build_object('id', "secondary_timezone", 'label', NULL, 'clock', true, 'isDefault', false))
          ELSE '[]'::jsonb
        END
 WHERE "time_zones" = '[]'::jsonb AND "primary_timezone" IS NOT NULL AND "primary_timezone" <> '';
