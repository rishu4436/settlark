import { randomUUID } from "node:crypto";
import { and, eq, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { type Database, schema } from "@settlark/db";
import { canonicalJson } from "@settlark/core";
import { sha256 } from "./crypto";

const quotes = schema.agentPayQuotes;
type Quote = typeof quotes.$inferSelect;
const MAX_ATTEMPTS = 5;
const LEASE_SECONDS = 30;
const HASH_VERSION = "sorted-json-v1";

export function resultDigest(value: unknown): string {
  return sha256(canonicalJson(value));
}

export function deliveryState(row: Quote, now = Date.now()) {
  if (row.resultJson != null) return "delivered";
  if (!row.verifiedAt) return "pending_payment";
  if (row.deliveryLease && (row.deliveryAvailableAt?.getTime() ?? 0) > now) return "delivering";
  if (row.deliveryAttempts >= MAX_ATTEMPTS) return "terminal_failed";
  if (row.deliveryError) return "retryable_failed";
  return "pending";
}

export async function persistDelivery(database: Database, id: string, deliver: (row: Quote) => Promise<unknown>): Promise<Quote> {
  const lease = randomUUID();
  const [claimed] = await database.update(quotes).set({
    deliveryLease: lease,
    deliveryAvailableAt: sql`now() + ${LEASE_SECONDS} * interval '1 second'`,
    deliveryAttempts: sql`${quotes.deliveryAttempts} + 1`,
  }).where(and(eq(quotes.id, id), isNotNull(quotes.verifiedAt), isNull(quotes.resultJson),
    lt(quotes.deliveryAttempts, MAX_ATTEMPTS),
    or(isNull(quotes.deliveryAvailableAt), lte(quotes.deliveryAvailableAt, sql`now()`)))).returning();

  if (claimed) {
    const fence = and(eq(quotes.id, id), eq(quotes.deliveryLease, lease), isNull(quotes.resultJson));
    let result: unknown;
    let digest: string | undefined;
    try {
      result = await deliver(claimed);
      if (result == null) throw new Error("Delivery result is required");
      digest = resultDigest(result);
    } catch {
      const delay = 5 * 2 ** (claimed.deliveryAttempts - 1);
      await database.update(quotes).set({
        deliveryError: "delivery_failed", deliveryLease: null,
        deliveryAvailableAt: sql`now() + ${delay} * interval '1 second'`,
      }).where(fence);
    }
    if (digest !== undefined) {
      await database.update(quotes).set({
        resultJson: result, resultHash: digest, resultHashVersion: HASH_VERSION,
        deliveredAt: sql`now()`, deliveryLease: null, deliveryAvailableAt: null, deliveryError: null,
      }).where(fence);
    }
  }

  const [canonical] = await database.select().from(quotes).where(eq(quotes.id, id)).limit(1);
  if (!canonical) throw new Error("Delivery quote no longer exists");
  return canonical;
}
