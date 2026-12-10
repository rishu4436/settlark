ALTER TABLE "agent_pay_quotes" ADD COLUMN "result_json" jsonb;
--> statement-breakpoint
ALTER TABLE "agent_pay_quotes" ADD COLUMN "result_hash" text;
--> statement-breakpoint
ALTER TABLE "agent_pay_quotes" ADD COLUMN "delivered_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "agent_pay_quotes" ADD COLUMN "delivery_error" text;
