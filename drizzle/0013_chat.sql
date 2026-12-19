-- Team chat (CHAT-01..08): channels per project / action item / team / DM, messages with
-- full-text search, attachments (storage port), reactions and per-person read state.
CREATE TYPE "public"."chat_channel_kind" AS ENUM('project', 'task', 'team', 'dm');--> statement-breakpoint
CREATE TYPE "public"."chat_member_role" AS ENUM('participant', 'watcher', 'reader');--> statement-breakpoint
CREATE TABLE "chat_attachments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"message_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_channel_members" (
	"channel_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"role" "chat_member_role" DEFAULT 'reader' NOT NULL,
	"last_read_at" timestamp with time zone,
	"muted" boolean DEFAULT false NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_channel_members_channel_id_employee_id_pk" PRIMARY KEY("channel_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "chat_channels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" "chat_channel_kind" NOT NULL,
	"project_id" uuid,
	"task_id" uuid,
	"team_id" uuid,
	"dm_key" text,
	"created_by" uuid,
	"last_message_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_channels_one_subject" CHECK (("chat_channels"."kind" = 'project' AND "chat_channels"."project_id" IS NOT NULL AND "chat_channels"."task_id" IS NULL AND "chat_channels"."team_id" IS NULL AND "chat_channels"."dm_key" IS NULL)
       OR ("chat_channels"."kind" = 'task' AND "chat_channels"."task_id" IS NOT NULL AND "chat_channels"."project_id" IS NULL AND "chat_channels"."team_id" IS NULL AND "chat_channels"."dm_key" IS NULL)
       OR ("chat_channels"."kind" = 'team' AND "chat_channels"."team_id" IS NOT NULL AND "chat_channels"."project_id" IS NULL AND "chat_channels"."task_id" IS NULL AND "chat_channels"."dm_key" IS NULL)
       OR ("chat_channels"."kind" = 'dm' AND "chat_channels"."dm_key" IS NOT NULL AND "chat_channels"."project_id" IS NULL AND "chat_channels"."task_id" IS NULL AND "chat_channels"."team_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"channel_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"mentions" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_body_len" CHECK (char_length("chat_messages"."body") <= 4000)
);
--> statement-breakpoint
CREATE TABLE "chat_reactions" (
	"message_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_reactions_message_id_employee_id_emoji_pk" PRIMARY KEY("message_id","employee_id","emoji"),
	CONSTRAINT "chat_reactions_emoji_len" CHECK (char_length("chat_reactions"."emoji") between 1 and 16)
);
--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_channel_members" ADD CONSTRAINT "chat_channel_members_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_channel_members" ADD CONSTRAINT "chat_channel_members_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_channels" ADD CONSTRAINT "chat_channels_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_channels" ADD CONSTRAINT "chat_channels_task_id_action_items_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."action_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_channels" ADD CONSTRAINT "chat_channels_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_channels" ADD CONSTRAINT "chat_channels_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_author_id_employees_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_deleted_by_id_employees_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reactions" ADD CONSTRAINT "chat_reactions_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reactions" ADD CONSTRAINT "chat_reactions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_attachments_file_uq" ON "chat_attachments" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "chat_attachments_message_idx" ON "chat_attachments" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "chat_channel_members_employee_idx" ON "chat_channel_members" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_channels_project_uq" ON "chat_channels" USING btree ("project_id") WHERE "chat_channels"."project_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_channels_task_uq" ON "chat_channels" USING btree ("task_id") WHERE "chat_channels"."task_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_channels_team_uq" ON "chat_channels" USING btree ("team_id") WHERE "chat_channels"."team_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_channels_dm_uq" ON "chat_channels" USING btree ("dm_key") WHERE "chat_channels"."dm_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "chat_channels_last_message_idx" ON "chat_channels" USING btree ("last_message_at");--> statement-breakpoint
CREATE INDEX "chat_messages_channel_created_idx" ON "chat_messages" USING btree ("channel_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_messages_author_idx" ON "chat_messages" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "chat_messages_search_idx" ON "chat_messages" USING gin (to_tsvector('english', "body"));
