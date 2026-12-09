ALTER TABLE "orders" ADD COLUMN "order_ref" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "plan_hash" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "recipients_hash" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "output_hash" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "receipt_hash" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "deliverable" jsonb;--> statement-breakpoint
ALTER TABLE "payroll_batches" ADD COLUMN "batch_key" text;--> statement-breakpoint
ALTER TABLE "payroll_batches" ADD COLUMN "rows_hash" text;--> statement-breakpoint
ALTER TABLE "payroll_batches" ADD COLUMN "payer" text;--> statement-breakpoint
ALTER TABLE "payroll_batches" ADD COLUMN "expiry" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "node_id" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "role" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "body" jsonb;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "consumed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "risk_reviews" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "platform_role" text;--> statement-breakpoint
ALTER TABLE "workflow_steps" ADD COLUMN "provider_key" text;--> statement-breakpoint
ALTER TABLE "workflow_steps" ADD COLUMN "recipient" text;--> statement-breakpoint
ALTER TABLE "workflow_steps" ADD COLUMN "quote_nonce" text;--> statement-breakpoint
ALTER TABLE "workflow_steps" ADD COLUMN "output" jsonb;--> statement-breakpoint
ALTER TABLE "workflow_steps" ADD COLUMN "output_hash" text;--> statement-breakpoint
ALTER TABLE "workflow_steps" ADD COLUMN "receipt" jsonb;--> statement-breakpoint
ALTER TABLE "workflow_steps" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_steps" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_versions" ADD COLUMN "content_hash" text;--> statement-breakpoint
ALTER TABLE "workflow_versions" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "workflow_versions" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "published_version_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_runs_order_mode" ON "workflow_runs" USING btree ("order_id","mode");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_steps_run_node" ON "workflow_steps" USING btree ("run_id","node_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_versions_wf_version" ON "workflow_versions" USING btree ("workflow_id","version");--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_nonce_unique" UNIQUE("nonce");