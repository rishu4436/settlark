import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@settlark/db";
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";
import { deliveryState, persistDelivery, resultDigest } from "../src/server/agent-pay-delivery";
import { recordCandidateHash } from "../src/server/agent-pay-confirmation";
import { handleAgentPay } from "../src/server/agent-pay";
import { randomToken, sha256 } from "../src/server/crypto";

const quotes = schema.agentPayQuotes;
let temporary: Awaited<ReturnType<typeof createTestDatabase>>;
let database: ReturnType<typeof getDb>;
let credentialId: string;
let userId: string;
const owner = "0x0000000000000000000000000000000000000011";
const agent = "0x0000000000000000000000000000000000000012";

async function paidQuote() {
  const [row] = await database.insert(quotes).values({
    credentialId, owner, agent, chainId: 44005, token: owner, vault: agent, recipient: agent,
    serviceId: "bitcoin-market", idempotencyKey: crypto.randomUUID(), inputHash: "fixture",
    paymentRef: crypto.randomUUID(), amount: "10000", expiresAt: new Date(), verifiedAt: new Date(),
  }).returning();
  return row!;
}

describe.skipIf(!testDatabaseAvailable())("Agent Pay delivery on PostgreSQL", () => {
  beforeAll(async () => {
    temporary = await createTestDatabase();
    database = getDb(temporary.url);
    vi.stubEnv("DATABASE_URL", temporary.url);
    vi.stubEnv("CHAIN_ID", "44005");
    vi.stubEnv("AGENT_VAULT_ADDRESS", agent);
    const [user] = await database.insert(schema.users).values({ displayName: "Delivery fixture" }).returning();
    userId = user!.id;
    await database.insert(schema.wallets).values({ userId, address: owner, chainId: 44005, isPrimary: true });
    const [credential] = await database.insert(schema.agentPayCredentials).values({
      userId: user!.id, owner, agent, chainId: 44005, expiresAt: new Date(), tokenHash: "fixture",
    }).returning();
    credentialId = credential!.id;
  }, 60_000);
  afterAll(async () => { vi.unstubAllEnvs(); await temporary?.drop(); });

  it("admits one provider attempt across ten parallel requests and reads the canonical result afterward", async () => {
    const row = await paidQuote();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const provider = vi.fn(async () => { await wait; return { zz: { b: 2, a: 1 }, a: 123 }; });
    const attempts = Array.from({ length: 10 }, () => persistDelivery(database, row.id, provider));
    try {
      await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce());
    } finally {
      release();
    }
    const responses = await Promise.all(attempts);
    const canonical = await persistDelivery(database, row.id, provider);
    expect(provider).toHaveBeenCalledOnce();
    expect(responses).toContainEqual(canonical);
    expect(canonical).toMatchObject({ resultJson: { zz: { a: 1, b: 2 }, a: 123 }, deliveredAt: expect.any(Date) });
    expect(canonical.resultHash).toBe(resultDigest(canonical.resultJson));
    expect(canonical.resultHash).toBe(resultDigest({ a: 123, zz: { a: 1, b: 2 } }));
    expect(deliveryState(canonical)).toBe("delivered");
  });

  it("recovers a dead lease and fences a late failure from overwriting success", async () => {
    const row = await paidQuote();
    let reject!: (error: Error) => void;
    const provider = vi.fn(() => new Promise<never>((_, rejectPromise) => { reject = rejectPromise; }));
    const stale = persistDelivery(database, row.id, provider);
    await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce());
    await database.update(quotes).set({ deliveryAvailableAt: new Date(0) }).where(and(eq(quotes.id, row.id), eq(quotes.deliveryAttempts, 1)));
    const delivered = await persistDelivery(database, row.id, async () => ({ usd: 123 }));
    reject(new Error("late failure"));
    expect(await stale).toEqual(delivered);
    expect(delivered).toMatchObject({ deliveryError: null, deliveryAttempts: 2, resultJson: { usd: 123 } });
  });

  it("preserves payment confirmation during a retryable service failure", async () => {
    const row = await paidQuote();
    const provider = vi.fn().mockRejectedValue(new Error("upstream details"));
    const failed = await persistDelivery(database, row.id, provider);
    expect(deliveryState(failed)).toBe("retryable_failed");
    expect(failed.verifiedAt).toEqual(row.verifiedAt);
    expect(failed.deliveryError).toBe("delivery_failed");
    expect(await persistDelivery(database, row.id, provider)).toEqual(failed);
    expect(provider).toHaveBeenCalledOnce();
  });

  it("persists only one unverified candidate and never records it as a paid transaction", async () => {
    const paid = await paidQuote();
    await database.update(quotes).set({ verifiedAt: null }).where(eq(quotes.id, paid.id));
    const submitted = [`0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`] as const;
    await Promise.all(submitted.map((hash) => recordCandidateHash(database, paid.id, hash)));
    const [row] = await database.select().from(quotes).where(eq(quotes.id, paid.id));
    expect(submitted).toContain(row!.candidateTxHash);
    expect(row).toMatchObject({ txHash: null, verifiedAt: null, candidateSubmittedAt: expect.any(Date) });
  });

  it("allows a replacement credential in the same scope and rejects revoked or other-agent credentials", async () => {
    const quote = await paidQuote();
    const expiry = new Date(Date.now() + 30_000);
    const issued = async (signer: string, revokedAt?: Date) => {
      const token = "sl_agent_" + randomToken(32);
      await database.insert(schema.agentPayCredentials).values({
        userId, owner, agent: signer, chainId: 44005, tokenHash: sha256(token), expiresAt: expiry, revokedAt,
      });
      return token;
    };
    const read = (token: string) => handleAgentPay(new Request("http://localhost/receipt", {
      headers: { authorization: "Bearer " + token },
    }), ["receipt", quote.id]);
    const response = await read(await issued(agent));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ quoteId: quote.id });
    await expect(read(await issued(owner))).rejects.toMatchObject({ status: 404 });
    await expect(read(await issued(agent, new Date()))).rejects.toMatchObject({ status: 401 });
  });
});
