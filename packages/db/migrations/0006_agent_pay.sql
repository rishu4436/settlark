CREATE TABLE "agent_pay_credentials" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL CONSTRAINT "agent_pay_credentials_user_id_users_id_fk" REFERENCES "users"("id"),
  "owner" text NOT NULL,
  "agent" text NOT NULL,
  "chain_id" integer NOT NULL,
  "token_hash" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "revoked_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_pay_credentials_hash" ON "agent_pay_credentials" ("token_hash");
--> statement-breakpoint
CREATE TABLE "agent_pay_quotes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "credential_id" uuid NOT NULL CONSTRAINT "agent_pay_quotes_credential_id_agent_pay_credentials_id_fk" REFERENCES "agent_pay_credentials"("id"),
  "service_id" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "input_hash" text NOT NULL,
  "chain_id" integer NOT NULL,
  "token" text NOT NULL,
  "vault" text NOT NULL,
  "owner" text NOT NULL,
  "agent" text NOT NULL,
  "recipient" text NOT NULL,
  "amount" numeric(78,0) NOT NULL,
  "payment_ref" text NOT NULL,
  "epoch" numeric(78,0),
  "deadline" numeric(78,0),
  "tx_hash" text,
  "block_number" numeric(78,0),
  "block_hash" text,
  "verified_at" timestamptz,
  "expires_at" timestamptz NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_pay_quotes_idempotency" ON "agent_pay_quotes" ("credential_id","idempotency_key");
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_pay_quotes_payment_ref" ON "agent_pay_quotes" ("chain_id","vault","payment_ref");
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_pay_quotes_tx" ON "agent_pay_quotes" ("chain_id","tx_hash");
