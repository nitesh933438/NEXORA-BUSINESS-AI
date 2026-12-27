-- Phase 5A.1: Production Launch Hardening (Distributed Rate Limiting, Distributed Idempotency, Account Deletion Workflow)
-- Strictly additive, idempotent migration safe for live Neon PostgreSQL databases.

CREATE TABLE IF NOT EXISTS "rate_limit_buckets" (
	"bucket_key" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"hit_count" integer DEFAULT 1 NOT NULL,
	"window_start" timestamp NOT NULL,
	"expires_at" timestamp NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rate_limit_buckets_expires_at_idx" ON "rate_limit_buckets" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rate_limit_buckets_scope_idx" ON "rate_limit_buckets" USING btree ("scope");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "idempotency_keys" (
	"id" serial PRIMARY KEY NOT NULL,
	"namespace" text NOT NULL,
	"actor_scope" text NOT NULL,
	"organization_id" integer,
	"organization_scope" text DEFAULT 'global' NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"http_status" integer,
	"response_json" text,
	"error_code" text,
	"error_message" text,
	"locked_until" timestamp NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_org_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idempotency_keys_scope_key_uidx" ON "idempotency_keys" USING btree ("namespace","actor_scope","organization_scope","idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idempotency_keys_expires_at_idx" ON "idempotency_keys" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idempotency_keys_status_lock_idx" ON "idempotency_keys" USING btree ("status","locked_until");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_deletion_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"target_user_id" integer NOT NULL,
	"target_uid" text NOT NULL,
	"target_email" text NOT NULL,
	"target_organization_id" integer,
	"scope" text DEFAULT 'account_and_personal_data' NOT NULL,
	"status" text DEFAULT 'pending_review' NOT NULL,
	"reason" text NOT NULL,
	"confirmation_phrase" text NOT NULL,
	"ownership_transfer_to_user_id" integer,
	"close_organization" boolean DEFAULT false NOT NULL,
	"estimated_review_days" integer DEFAULT 30 NOT NULL,
	"retention_notice" text NOT NULL,
	"reviewed_by_user_id" integer,
	"reviewed_by_email" text,
	"reviewed_at" timestamp,
	"review_notes" text,
	"executed_by_user_id" integer,
	"executed_by_email" text,
	"executed_at" timestamp,
	"firebase_deletion_status" text DEFAULT 'not_attempted' NOT NULL,
	"firebase_deletion_error" text,
	"storage_deletion_summary_json" text,
	"execution_result_json" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_deletion_requests" ADD CONSTRAINT "acct_del_req_target_user_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_deletion_requests" ADD CONSTRAINT "acct_del_req_target_org_fk" FOREIGN KEY ("target_organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_deletion_requests" ADD CONSTRAINT "acct_del_req_transfer_user_fk" FOREIGN KEY ("ownership_transfer_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_deletion_requests" ADD CONSTRAINT "acct_del_req_reviewed_by_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_deletion_requests" ADD CONSTRAINT "acct_del_req_executed_by_fk" FOREIGN KEY ("executed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "account_deletion_requests_req_id_uidx" ON "account_deletion_requests" USING btree ("request_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_deletion_requests_user_status_idx" ON "account_deletion_requests" USING btree ("target_user_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_deletion_requests_org_status_idx" ON "account_deletion_requests" USING btree ("target_organization_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_deletion_requests_status_created_idx" ON "account_deletion_requests" USING btree ("status","created_at");
