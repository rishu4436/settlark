ALTER TABLE "checkouts" ADD COLUMN "payment_ref" text;--> statement-breakpoint
ALTER TABLE "claim_links" ADD COLUMN "claim_ref" text;--> statement-breakpoint
ALTER TABLE "claim_links" ADD COLUMN "funder" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "payment_ref" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "sub_ref" text;