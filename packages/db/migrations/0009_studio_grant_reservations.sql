CREATE TABLE "agent_grant_reservations" (
  "order_id" uuid PRIMARY KEY REFERENCES "orders" ("id"),
  "grant_id" uuid NOT NULL REFERENCES "agent_grants" ("id"),
  "reserved_amount" numeric(78,0) NOT NULL CHECK ("reserved_amount" >= 0),
  "charged_amount" numeric(78,0) NOT NULL DEFAULT 0 CHECK ("charged_amount" >= 0 AND "charged_amount" <= "reserved_amount"),
  "status" text NOT NULL DEFAULT 'reserved' CHECK ("status" IN ('reserved', 'settled', 'released'))
);
--> statement-breakpoint
CREATE INDEX "agent_grant_reservations_capacity" ON "agent_grant_reservations" ("grant_id", "status");
