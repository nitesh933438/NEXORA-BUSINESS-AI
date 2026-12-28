-- NEXORA BUSINESS AI — PHASE 5E: POST-DEPLOYMENT ADDITIVE SYNC FOR PHASE 4D-4
-- Contains strictly additive statements separated from 0004_phase4d4_reporting_and_schedules.sql
-- after restoring immutable production-recorded 0004.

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
