CREATE TABLE "account_prefs" (
	"address" text PRIMARY KEY NOT NULL,
	"accepted_tokens" jsonb DEFAULT '["tUSD8"]'::jsonb NOT NULL,
	"default_note" text,
	"sender_name" text,
	"sender_details" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_address" text NOT NULL,
	"address" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "username_releases" (
	"handle" text PRIMARY KEY NOT NULL,
	"previous_address" text NOT NULL,
	"hold_until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usernames" (
	"address" text PRIMARY KEY NOT NULL,
	"handle" text NOT NULL,
	"user_id" uuid,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "payer_address" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "creator_address" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "subtotal" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "discount" numeric(78, 0) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "tax_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "accepted_tokens" jsonb;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "sender_name" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "sender_details" text;--> statement-breakpoint
ALTER TABLE "usernames" ADD CONSTRAINT "usernames_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_owner_address_unique" ON "contacts" USING btree ("owner_address","address");--> statement-breakpoint
CREATE UNIQUE INDEX "usernames_handle_unique" ON "usernames" USING btree ("handle");