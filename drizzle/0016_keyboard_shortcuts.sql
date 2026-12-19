CREATE TABLE "shortcut_overrides" (
	"employee_id" uuid NOT NULL,
	"action_id" text NOT NULL,
	"bindings" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shortcut_overrides_employee_id_action_id_pk" PRIMARY KEY("employee_id","action_id")
);
--> statement-breakpoint
CREATE TABLE "shortcut_settings" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"single_key" boolean DEFAULT true NOT NULL,
	"hints" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shortcut_overrides" ADD CONSTRAINT "shortcut_overrides_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shortcut_settings" ADD CONSTRAINT "shortcut_settings_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;