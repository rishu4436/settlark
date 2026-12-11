/**
 * Reward job for wallet-first users: a wallet-only account (no email, personal workspace created on first send) must be
 * credited when its invoice is paid, the payer must not be, a self-payment is held as pending, and an unknown payment
 * credits nobody. Uses a real Postgres and a fake RPC client that returns a real encoded Paid log.
 * Skipped visibly without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { encodeAbiParameters, encodeEventTopics, type Hex, type PublicClient } from "viem";
import { checkoutAbi } from "@settlark/chain";
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";
import { awardFirstIssuedInvoice, handleReward } from "../src/rewards.js";
import { ensureSeasons } from "../src/seasons.js";
import type { WatchedContract } from "../src/abi.js";
import type { JobRow } from "../src/jobs.js";
import type { Sql } from "../src/db.js";

const enabled = testDatabaseAvailable();
const CHECKOUT = "0x4444444444444444444444444444444444444444" as const;
const MERCHANT = "0x1111111111111111111111111111111111111111" as const;
const PAYER = "0x2222222222222222222222222222222222222222" as const;
const hex = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

function paidLog(paymentId: Hex, payer: `0x${string}`, merchant: `0x${string}`, logIndex: number) {
  const topics = encodeEventTopics({ abi: checkoutAbi, eventName: "Paid", args: { paymentId, payer, merchant } });
  const data = encodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], [10_000n, hex(99)]);
  return { logIndex, address: CHECKOUT, topics, data };
}

describe.skipIf(!enabled)("reward job maps wallet-first users", () => {
  let sql: Sql;
  let drop: (() => Promise<void>) | null = null;
  let merchantUser: string;
  let payerUser: string;
  let n = 0;
  const contracts: WatchedContract[] = [{ name: "checkout", address: CHECKOUT, abi: checkoutAbi as never }];

  beforeAll(async () => {
    const db = await createTestDatabase();
    drop = db.drop;
    sql = postgres(db.url, { max: 2, onnotice: () => {} }) as unknown as Sql;
    await ensureSeasons(sql);
    // Exactly what the wallet-first flow creates: users with a wallet and no email, plus a personal workspace on first send.
    const make = async (address: string) => {
      const [u] = await sql<{ id: string }[]>`insert into users (display_name) values ('New account') returning id`;
      await sql`insert into wallets (user_id, address, chain_id, is_primary) values (${u!.id}, ${address}, 44005, true)`;
      return u!.id;
    };
    merchantUser = await make(MERCHANT);
    payerUser = await make(PAYER);
    const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug, owner_id) values ('@lark_merchant', 'w-11111111-abcd', ${merchantUser}) returning id`;
    await sql`insert into memberships (org_id, user_id, role) values (${org!.id}, ${merchantUser}, 'owner')`;
    await sql`insert into invoices (org_id, number, public_token, amount, recipient, creator_address, payer_address, expected_payer, chain_id, status, payment_id, terms_hash)
      values (${org!.id}, 'INV-1', 'tok-1', 10000, ${MERCHANT}, ${MERCHANT}, ${PAYER}, ${PAYER}, 44005, 'issued', ${hex(1)}, ${hex(2)})`;
    await sql`insert into invoices (org_id, number, public_token, amount, recipient, creator_address, payer_address, expected_payer, chain_id, status, payment_id, terms_hash)
      values (${org!.id}, 'INV-2', 'tok-2', 10000, ${MERCHANT}, ${MERCHANT}, ${MERCHANT}, ${MERCHANT}, 44005, 'issued', ${hex(3)}, ${hex(2)})`;
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
    await drop?.();
  });

  async function run(paymentId: Hex, payer: `0x${string}`, merchant: `0x${string}`, canonical = true) {
    n += 1;
    const txHash = hex(1000 + n);
    const blockHash = hex(2000 + n);
    const log = paidLog(paymentId, payer, merchant, n);
    const [event] = await sql<{ id: string }[]>`
      insert into chain_events (chain_id, contract, tx_hash, log_index, block_number, block_hash, event_name, payload)
      values (44005, ${CHECKOUT}, ${txHash}, ${n}, 100, ${blockHash}, 'Paid', '{}') returning id`;
    const client = {
      getTransactionReceipt: async () => ({ status: "success", blockHash, transactionHash: txHash, blockNumber: 100n, logs: [log] }),
      getBlock: async () => ({ hash: canonical ? blockHash : hex(3000) }),
    } as unknown as PublicClient;
    const job = { id: `j${n}`, type: "reward", idempotency_key: `k${n}`, payload: { chainEventId: event!.id }, status: "leased", lease_owner: "t", attempts: 1, max_attempts: 8, last_error: null } satisfies JobRow;
    return handleReward(sql, client, contracts, 200n, job);
  }

  const ledgerOf = (userId: string) => sql<{ mission: string; points: string; status: string; season_id: string }[]>`select mission, points::text, status, season_id from points_ledger where user_id = ${userId}`;

  it("credits the merchant's wallet-only account 500 points on the Genesis season, and not the payer", async () => {
    expect(await run(hex(1), PAYER, MERCHANT)).toBe("award credited");
    expect(await ledgerOf(merchantUser)).toEqual([{ mission: "first_received_payment", points: "500", status: "credited", season_id: "00000000-0000-4000-8000-000000000001" }]);
    expect(await ledgerOf(payerUser)).toEqual([]);
  });

  it("is idempotent: the same payment again records nothing new", async () => {
    const again = await run(hex(1), PAYER, MERCHANT);
    expect(again).toMatch(/already/i);
    expect((await ledgerOf(merchantUser)).length).toBe(1);
  });

  it("holds a self-payment as pending and opens a risk review instead of crediting", async () => {
    // The merchant already has first_received_payment, so use a fresh user to see the hold.
    const [u] = await sql<{ id: string }[]>`insert into users (display_name) values ('New account') returning id`;
    await sql`insert into wallets (user_id, address, chain_id, is_primary) values (${u!.id}, '0x5555555555555555555555555555555555555555', 44005, true)`;
    const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug, owner_id) values ('self', 'w-55555555-abcd', ${u!.id}) returning id`;
    await sql`insert into invoices (org_id, number, public_token, amount, recipient, creator_address, payer_address, expected_payer, chain_id, status, payment_id, terms_hash)
      values (${org!.id}, 'INV-3', 'tok-3', 10000, '0x5555555555555555555555555555555555555555', '0x5555555555555555555555555555555555555555', '0x5555555555555555555555555555555555555555', '0x5555555555555555555555555555555555555555', 44005, 'issued', ${hex(7)}, ${hex(2)})`;
    expect(await run(hex(7), "0x5555555555555555555555555555555555555555", "0x5555555555555555555555555555555555555555")).toBe("award held for review");
    expect(await ledgerOf(u!.id)).toEqual([expect.objectContaining({ mission: "first_received_payment", status: "pending" })]);
    const reviews = await sql`select id from risk_reviews where user_id = ${u!.id} and status = 'open'`;
    expect(reviews.length).toBe(1);
  });

  it("credits nobody for a payment with no invoice or checkout record (no invented awards)", async () => {
    await expect(run(hex(404), PAYER, MERCHANT)).rejects.toThrow(/no user mapped/);
    expect((await ledgerOf(payerUser)).length).toBe(0);
  });

  it("holds rewards when the receipt block differs from the canonical block", async () => {
    await expect(run(hex(1), PAYER, MERCHANT, false)).rejects.toThrow(/event is not final/);
  });

  it("awards first_issued_invoice once to the workspace owner when an invoice is published", async () => {
    const [inv] = await sql<{ id: string }[]>`select id from invoices where number = 'INV-2'`;
    const [other] = await sql<{ id: string }[]>`select id from invoices where number = 'INV-1'`;
    expect(await awardFirstIssuedInvoice(sql, inv!.id)).toBe("no published invoice owner");
    await sql`update invoices set issued_at = now() where id in (${inv!.id}, ${other!.id})`;
    expect(await awardFirstIssuedInvoice(sql, inv!.id)).toBe("award credited");
    expect(await awardFirstIssuedInvoice(sql, other!.id)).toMatch(/already/i);
    const rows = await sql`select points::text from points_ledger where user_id = ${merchantUser} and mission = 'first_issued_invoice'`;
    expect(rows).toEqual([{ points: "50" }]);
  });
});
