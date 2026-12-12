CREATE TABLE "merchant_stores" (
  "org_id" uuid PRIMARY KEY REFERENCES "organizations" ("id"),
  "slug" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "telegram_enabled" boolean NOT NULL DEFAULT false
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "merchant_listing" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE INDEX "products_merchant_catalog" ON "products" ("org_id", "created_at", "id") WHERE "merchant_listing";
--> statement-breakpoint
ALTER TABLE "checkouts" ADD COLUMN "merchant_available_until" timestamptz;
--> statement-breakpoint
CREATE INDEX "checkouts_product" ON "checkouts" ("product_id") WHERE "product_id" IS NOT NULL;
