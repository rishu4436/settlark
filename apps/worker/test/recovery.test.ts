/**
 * Worker fixes from the 10 Dec audit, on a throwaway Postgres:
 *  - dead-job recovery: an exhausted job whose lease expired becomes visible as dead; idempotent dead jobs are requeued
 *    (capped), permanent failures and non-idempotent types stay dead;
 *  - invoice effects: InvoiceCreated issues a draft only when every term (incl. the payer binding) matches; Cancelled
 *    cancels; Paid records the actual payer and refuses a payer other than the bound one.
 * Skipped visibly without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { Hex } from "viem";
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";
import { recoverJobs, requeueDeadJobs } from "../src/jobs.js";
import { applyVerified } from "../src/effects.js";
import type { Sql } from "../src/db.js";

const enabled = testDatabaseAvailable();
const MERCHANT = "0x1111111111111111111111111111111111111111";
const PAYER = "0x2222222222222222222222222222222222222222";
const OTHER = "0x3333333333333333333333333333333333333333";
const ZERO = "0x0000000000000000000000000000000000000000";
const hex = (n: number) => (`0x${n.toString(16).padStart(64, "0")}`) as Hex;

describe.skipIf(!enabled)("worker recovery and invoice effects", () => {
  let sql: Sql;
  let drop: (() => Promise<void>) | null = null;
  let orgId: string;

  beforeAll(async () => {
    const db = await createTestDatabase();
    drop = db.drop;
    sql = postgres(db.url, { max: 2, onnotice: () => {} }) as unknown as Sql;
    const [user] = await sql<{ id: string }[]>`insert into users (display_name) values ('w') returning id`;
    const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug, owner_id) values ('o', ${`o-${Date.now()}`}, ${user!.id}) returning id`;
    orgId = org!.id;
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
    await drop?.();
  });

  it("marks exhausted expired leases dead and requeues only idempotent, non-permanent dead jobs (capped)", async () => {
    await sql`insert into jobs (type, idempotency_key, payload, status, attempts, max_attempts, lease_owner, lease_until) values ('reward', 'stuck-1', '{}', 'leased', 8, 8, 'w1', now() - interval '1 minute')`;
    await sql`insert into jobs (type, idempotency_key, payload, status, attempts, max_attempts, dead_at, last_error) values ('webhook', 'dead-transient', '{}', 'dead', 8, 8, now() - interval '1 hour', 'ECONNRESET')`;
    await sql`insert into jobs (type, idempotency_key, payload, status, attempts, max_attempts, dead_at, last_error) values ('webhook', 'dead-permanent', '{}', 'dead', 1, 8, now() - interval '1 hour', 'permanent: bad payload')`;
    await sql`insert into jobs (type, idempotency_key, payload, status, attempts, max_attempts, dead_at, last_error) values ('payroll', 'dead-payroll', '{}', 'dead', 8, 8, now() - interval '1 hour', 'rpc down')`;
    await sql`insert into jobs (type, idempotency_key, payload, status, attempts, max_attempts, dead_at, last_error, requeues) values ('reward', 'dead-capped', '{}', 'dead', 8, 8, now() - interval '1 hour', 'rpc down', 3)`;
    const report = await recoverJobs(sql, { minDeadMinutes: 10 });
    expect(report.expiredToDead).toBe(1);
    expect(report.requeued).toBe(1);
    const rows = Object.fromEntries((await sql<{ idempotency_key: string; status: string; attempts: number; requeues: number }[]>`select idempotency_key, status, attempts, requeues from jobs`).map((r) => [r.idempotency_key, r]));
    expect(rows["stuck-1"]).toMatchObject({ status: "dead" });
    expect(rows["dead-transient"]).toMatchObject({ status: "pending", attempts: 0, requeues: 1 });
    expect(rows["dead-permanent"]!.status).toBe("dead");
    expect(rows["dead-payroll"]!.status).toBe("dead");
    expect(rows["dead-capped"]!.status).toBe("dead");
    // The freshly dead (stuck-1) waits minDeadMinutes before an automatic requeue; an operator can requeue it now.
    const [stuck] = await sql<{ id: string }[]>`select id from jobs where idempotency_key = 'stuck-1'`;
    expect(await requeueDeadJobs(sql, [stuck!.id])).toBe(1);
    expect((await sql`select status from jobs where id = ${stuck!.id}`)[0]!.status).toBe("pending");
  });

  async function invoice(fields: { status: string; paymentId: Hex; expectedPayer?: string | null }) {
    const [row] = await sql<{ id: string }[]>`
      insert into invoices (org_id, number, public_token, amount, recipient, creator_address, payer_address, expected_payer, chain_id, status, payment_id, terms_hash)
      values (${orgId}, 'SL-T', ${`t-${fields.paymentId}`}, 20000, ${MERCHANT}, ${MERCHANT}, ${PAYER}, ${fields.expectedPayer ?? null}, 31337, ${fields.status}, ${fields.paymentId}, ${hex(999)})
      returning id
    `;
    return row!.id;
  }
  const log = (eventName: string, args: Record<string, unknown>, n: number) => ({ eventName, args, transactionHash: hex(n), logIndex: 0, blockNumber: 1n, blockHash: hex(n + 1), address: ZERO as `0x${string}` });
  const status = async (id: string) => (await sql<{ status: string; paid_by_address: string | null; cancel_tx_hash: string | null }[]>`select status, paid_by_address, cancel_tx_hash from invoices where id = ${id}`)[0]!;

  it("issues a draft from InvoiceCreated only when the payer binding and terms match", async () => {
    const good = await invoice({ status: "publishing", paymentId: hex(1), expectedPayer: PAYER });
    const ok = await applyVerified(sql, log("InvoiceCreated", { paymentId: hex(1), merchant: MERCHANT, expectedPayer: PAYER, amount: 20000n, termsHash: hex(999) }, 10), { chainId: 31337, escrow: null });
    expect(ok.matched).toBe(true);
    expect((await status(good)).status).toBe("issued");
    const bad = await invoice({ status: "draft", paymentId: hex(2), expectedPayer: PAYER });
    const res = await applyVerified(sql, log("InvoiceCreated", { paymentId: hex(2), merchant: MERCHANT, expectedPayer: ZERO, amount: 20000n, termsHash: hex(999) }, 11), { chainId: 31337, escrow: null });
    expect(res.mismatch).toContain("payer binding differs");
    expect((await status(bad)).status).toBe("draft");
  });

  it("cancels from Cancelled and records the actual payer from Paid (refusing an unbound payer)", async () => {
    const c = await invoice({ status: "cancelling", paymentId: hex(3), expectedPayer: PAYER });
    expect((await applyVerified(sql, log("Cancelled", { paymentId: hex(3), merchant: MERCHANT }, 12), { chainId: 31337, escrow: null })).matched).toBe(true);
    expect(await status(c)).toMatchObject({ status: "cancelled", cancel_tx_hash: hex(12) });
    const p = await invoice({ status: "issued", paymentId: hex(4), expectedPayer: PAYER });
    const wrong = await applyVerified(sql, log("Paid", { paymentId: hex(4), payer: OTHER, merchant: MERCHANT, amount: 20000n, termsHash: hex(999) }, 13), { chainId: 31337, escrow: null });
    expect(wrong.mismatch).toContain("payer differs from the bound payer");
    expect((await status(p)).status).toBe("issued");
    const right = await applyVerified(sql, log("Paid", { paymentId: hex(4), payer: PAYER, merchant: MERCHANT, amount: 20000n, termsHash: hex(999) }, 14), { chainId: 31337, escrow: null });
    expect(right.matched).toBe(true);
    expect(await status(p)).toMatchObject({ status: "paid", paid_by_address: PAYER });
  });
});
