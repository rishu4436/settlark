ALTER TABLE "agent_pay_quotes"
  ADD COLUMN "delivery_lease" uuid,
  ADD COLUMN "delivery_available_at" timestamptz,
  ADD COLUMN "delivery_attempts" integer NOT NULL DEFAULT 0,
  ADD COLUMN "result_hash_version" text,
  ADD COLUMN "candidate_tx_hash" text,
  ADD COLUMN "candidate_submitted_at" timestamptz;
