CREATE TABLE "my_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"body" jsonb DEFAULT '{"type":"doc","content":[]}'::jsonb NOT NULL,
	"body_text" text DEFAULT '' NOT NULL,
	"color" text DEFAULT 'none' NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"source_url" text,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"search" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, coalesce(title, '') || ' ' || coalesce(body_text, ''))) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "my_notes_title_len" CHECK (char_length("my_notes"."title") <= 200),
	CONSTRAINT "my_notes_color" CHECK ("my_notes"."color" in ('none', 'gold', 'green', 'blue', 'pink', 'teal', 'red'))
);
--> statement-breakpoint
CREATE TABLE "my_reminders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"todo_id" uuid,
	"note_id" uuid,
	"timezone" text NOT NULL,
	"anchor_date" date NOT NULL,
	"local_time" time NOT NULL,
	"repeat" text DEFAULT 'none' NOT NULL,
	"respect_quiet_hours" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"fire_at" timestamp with time zone NOT NULL,
	"seq" integer DEFAULT 1 NOT NULL,
	"last_fired_at" timestamp with time zone,
	"fire_count" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "my_reminders_title_len" CHECK (char_length("my_reminders"."title") between 1 and 300),
	CONSTRAINT "my_reminders_repeat" CHECK ("my_reminders"."repeat" in ('none', 'daily', 'weekdays', 'weekly', 'monthly')),
	CONSTRAINT "my_reminders_status" CHECK ("my_reminders"."status" in ('scheduled', 'fired', 'done')),
	CONSTRAINT "my_reminders_one_parent" CHECK ("my_reminders"."todo_id" IS NULL OR "my_reminders"."note_id" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "my_todos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"notes" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"due_date" date,
	"due_time" time,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"position" double precision DEFAULT 0 NOT NULL,
	"source_url" text,
	"completed_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "my_todos_title_len" CHECK (char_length("my_todos"."title") between 1 and 300),
	CONSTRAINT "my_todos_priority" CHECK ("my_todos"."priority" in ('normal', 'high'))
);
--> statement-breakpoint
ALTER TABLE "my_notes" ADD CONSTRAINT "my_notes_owner_id_employees_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "my_reminders" ADD CONSTRAINT "my_reminders_owner_id_employees_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "my_reminders" ADD CONSTRAINT "my_reminders_todo_id_my_todos_id_fk" FOREIGN KEY ("todo_id") REFERENCES "public"."my_todos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "my_reminders" ADD CONSTRAINT "my_reminders_note_id_my_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."my_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "my_todos" ADD CONSTRAINT "my_todos_owner_id_employees_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "my_notes_owner_idx" ON "my_notes" USING btree ("owner_id","pinned","updated_at") WHERE "my_notes"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "my_notes_search_idx" ON "my_notes" USING gin ("search");--> statement-breakpoint
CREATE INDEX "my_reminders_owner_idx" ON "my_reminders" USING btree ("owner_id","status","fire_at") WHERE "my_reminders"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "my_reminders_due_idx" ON "my_reminders" USING btree ("fire_at") WHERE "my_reminders"."deleted_at" IS NULL AND "my_reminders"."status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "my_reminders_todo_idx" ON "my_reminders" USING btree ("todo_id");--> statement-breakpoint
CREATE INDEX "my_reminders_note_idx" ON "my_reminders" USING btree ("note_id");--> statement-breakpoint
CREATE INDEX "my_todos_owner_idx" ON "my_todos" USING btree ("owner_id","completed_at","due_date") WHERE "my_todos"."deleted_at" IS NULL;