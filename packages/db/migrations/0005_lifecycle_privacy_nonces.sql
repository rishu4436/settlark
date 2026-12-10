CREATE TABLE "username_claim_nonces" (
	"nonce" text PRIMARY KEY NOT NULL,
	"address" text NOT NULL,
	"handle" text NOT NULL,
	"domain" text NOT NULL,
	"chain_id" integer NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "expected_payer" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "paid_by_address" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "publish_tx_hash" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "publish_submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "cancel_tx_hash" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "cancel_submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "pending_pay_tx_hash" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "pending_pay_submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "last_sync_error" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "details_public" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "dead_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "requeues" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usernames" ADD COLUMN "proof" text;--> statement-breakpoint
ALTER TABLE "usernames" ADD COLUMN "business_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "usernames" ADD COLUMN "business_name" text;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_creator_idempotency" ON "invoices" USING btree ("creator_address","idempotency_key");