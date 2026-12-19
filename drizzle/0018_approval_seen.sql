CREATE TABLE "approval_seen" (
	"request_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_seen_request_id_employee_id_pk" PRIMARY KEY("request_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "approval_seen_settings" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"share_seen" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approval_seen" ADD CONSTRAINT "approval_seen_request_id_approval_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."approval_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_seen" ADD CONSTRAINT "approval_seen_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_seen_settings" ADD CONSTRAINT "approval_seen_settings_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_seen_request_idx" ON "approval_seen" USING btree ("request_id");