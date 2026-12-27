-- NEXORA BUSINESS AI — PHASE 4D-3 & PHASE 4D-4 / 4D-4.1 / 4D-4.2:
-- AUDIT LOGS HARDENING (F-014) + ADVANCED REPORTING & SCHEDULED BUSINESS REPORTS (F-015)
-- Strictly additive & idempotent PostgreSQL migration (safe for repeat execution; zero destructive DDL/DML).

ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "actor_name" text;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "action_category" text DEFAULT 'general' NOT NULL;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "description" text;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "old_values" jsonb;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "new_values" jsonb;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "request_id" text;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'user' NOT NULL;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "ip_address" text;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "user_agent" text;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'success' NOT NULL;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "idempotency_key" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_logs_org_action_idx" ON "audit_logs" USING btree ("organization_id", "action");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_logs_org_entity_idx" ON "audit_logs" USING btree ("organization_id", "entity_type", "entity_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_logs_org_category_idx" ON "audit_logs" USING btree ("organization_id", "action_category");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "audit_logs_org_idempotency_uidx" ON "audit_logs" USING btree ("organization_id", "idempotency_key");
--> statement-breakpoint
ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "report_type" text DEFAULT 'sales' NOT NULL;
--> statement-breakpoint
ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "description" text;
--> statement-breakpoint
ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "is_favorite" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "updated_at" timestamp DEFAULT now() NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "saved_reports_org_type_idx" ON "saved_reports" USING btree ("organization_id", "report_type");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "report_schedules" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL,
  "saved_report_id" integer,
  "created_by_user_id" integer,
  "created_by_email" text,
  "name" text NOT NULL,
  "report_type" text NOT NULL,
  "category" text DEFAULT 'financial' NOT NULL,
  "config_json" text DEFAULT '{}' NOT NULL,
  "frequency" text NOT NULL,
  "interval_days" integer DEFAULT 1 NOT NULL,
  "day_of_week" integer,
  "day_of_month" integer,
  "scheduled_time" text DEFAULT '09:00' NOT NULL,
  "timezone" text DEFAULT 'UTC' NOT NULL,
  "export_format" text DEFAULT 'csv' NOT NULL,
  "recipients_json" text DEFAULT '[]' NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "last_run_at" timestamp,
  "next_run_at" timestamp,
  "last_status" text DEFAULT 'pending' NOT NULL,
  "last_error_summary" text,
  "consecutive_failures" integer DEFAULT 0 NOT NULL,
  "locked_until" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_saved_report_id_saved_reports_id_fk" FOREIGN KEY ("saved_report_id") REFERENCES "public"."saved_reports"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "report_schedules_org_idx" ON "report_schedules" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "report_schedules_org_status_next_idx" ON "report_schedules" USING btree ("organization_id", "status", "next_run_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "report_schedules_status_next_idx" ON "report_schedules" USING btree ("status", "next_run_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "report_executions" (
  "id" serial PRIMARY KEY NOT NULL,
  "organization_id" integer NOT NULL,
  "schedule_id" integer,
  "saved_report_id" integer,
  "triggered_by_user_id" integer,
  "trigger_source" text DEFAULT 'scheduled' NOT NULL,
  "report_name" text NOT NULL,
  "report_type" text NOT NULL,
  "export_format" text DEFAULT 'csv' NOT NULL,
  "status" text DEFAULT 'running' NOT NULL,
  "row_count" integer DEFAULT 0 NOT NULL,
  "file_size_bytes" integer DEFAULT 0 NOT NULL,
  "duration_ms" integer DEFAULT 0 NOT NULL,
  "recipient_count" integer DEFAULT 0 NOT NULL,
  "delivered_count" integer DEFAULT 0 NOT NULL,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "error_summary" text,
  "artifact_content" text,
  "artifact_expires_at" timestamp,
  "recipients_snapshot_json" text DEFAULT '[]' NOT NULL,
  "summary_json" text,
  "idempotency_key" text,
  "started_at" timestamp DEFAULT now() NOT NULL,
  "completed_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "artifact_expires_at" timestamp;
--> statement-breakpoint
ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "recipients_snapshot_json" text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "report_executions" ADD CONSTRAINT "report_executions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "report_executions" ADD CONSTRAINT "report_executions_schedule_id_report_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."report_schedules"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "report_executions" ADD CONSTRAINT "report_executions_saved_report_id_saved_reports_id_fk" FOREIGN KEY ("saved_report_id") REFERENCES "public"."saved_reports"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "report_executions" ADD CONSTRAINT "report_executions_triggered_by_user_id_users_id_fk" FOREIGN KEY ("triggered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "report_executions_org_idx" ON "report_executions" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "report_executions_schedule_idx" ON "report_executions" USING btree ("schedule_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "report_executions_org_started_idx" ON "report_executions" USING btree ("organization_id", "started_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "report_executions_org_idemp_uidx" ON "report_executions" USING btree ("organization_id", "idempotency_key");
