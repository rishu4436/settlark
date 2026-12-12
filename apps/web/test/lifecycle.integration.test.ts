/**
 * Audit fixes on a real chain (local anvil + the real SettlarkCheckout and a mock tUSD8) and the real API handler on a
 * throwaway Postgres:
 *  - P0 recipient restriction: recipient-specific invoices are published with expectedPayer = the payer wallet; another
 *    wallet's pay() reverts UnexpectedPayer; the right wallet pays.
 *  - P0 issue state: send creates a DRAFT (idempotent by key), invisible to the payer until the chain shows the terms;
 *    a stuck publish (reverted) recovers to draft.
 *  - P0 cancel: published invoices cannot be cancelled DB-only; Checkout.cancel is required, the API marks cancelled
 *    only once final, and pay() then reverts IsCancelled.
 *  - P0/P1 payment confirmation + attribution: /payments/confirm stores the actual payer; sync reconciles a payment
 *    the API was never told about.
 *  - P1 privacy: the public link hides items, notes and sender details from strangers; the billed wallet sees them.
 *  - P1 fees: the estimate is labelled as an estimate (simulation when possible), never a maximum.
 * Skipped visibly without TEST_DATABASE_URL or anvil.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAddress, type Address, type Hex } from "viem";

vi.mock("next/headers", () => {
  const jar = new Map<string, string>();
  return {
    cookies: async () => ({
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
      set: (name: string, value: string) => void jar.set(name, value),
    }),
  };
});
import { checkoutAbi, mockTokenAbi, erc20Abi } from "@settlark/chain";
import { anvilAvailable, startAnvil, type Anvil } from "@settlark/chain/testing";
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";

const enabled = testDatabaseAvailable() && anvilAvailable();
const ORIGIN = "http://localhost:3000";
const OPEN: Address = "0x0000000000000000000000000000000000000000";

type Actor = { userId: string; token: string; csrf: string; address: Address };

let drop: (() => Promise<void>) | null = null;
let handleApi: (request: Request, path: string[]) => Promise<Response>;
let HttpError: new (...args: never[]) => Error & { status: number; code?: string; details?: Record<string, unknown> };
let sql: import("postgres").Sql;
let anvil: Anvil;
let checkout: Address;
let token: Address;

async function call(actor: Actor | null, method: string, route: string, body?: unknown) {
  const headers = new Headers({ origin: ORIGIN });
  if (actor) {
    headers.set("cookie", `sl_session=${actor.token}; sl_csrf=${actor.csrf}`);
    headers.set("x-settlark-csrf", actor.csrf);
  }
  if (body !== undefined) headers.set("content-type", "application/json");
  const request = new Request(`${ORIGIN}/api/v1/${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    const response = await handleApi(request, route.split("?")[0]!.split("/"));
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, body: { ...(error.details ?? {}), error: error.message, code: error.code } as Record<string, any> };
    throw error;
  }
}

async function walletActor(address: Address): Promise<Actor> {
  const [user] = await sql<{ id: string }[]>`insert into users (display_name) values ('wallet user') returning id`;
  await sql`insert into wallets (user_id, address, chain_id, is_primary) values (${user!.id}, ${address}, 31337, true)`;
  const tokenValue = randomBytes(32).toString("base64url");
  const csrf = randomBytes(24).toString("base64url");
  const tokenHash = createHash("sha256").update(tokenValue).digest("hex");
  await sql`insert into sessions (user_id, token_hash, csrf_token, expires_at) values (${user!.id}, ${tokenHash}, ${csrf}, now() + interval '1 day')`;
  return { userId: user!.id, token: tokenValue, csrf, address };
}

async function send(from: Address, fn: "create" | "cancel" | "pay", args: readonly unknown[], gas?: bigint): Promise<Hex> {
  return anvil.wallet(from).writeContract({ address: checkout, abi: checkoutAbi, functionName: fn as never, args: args as never, account: from, chain: undefined, ...(gas ? { gas } : {}) } as never);
}

async function mine(n = 6) {
  await anvil.test.mine({ blocks: n });
}

const LINES = [{ description: "Brand kit", quantity: "1", amount: "0.02" }];

describe.skipIf(!enabled)("invoice lifecycle on chain (anvil + Postgres)", () => {
  let merchant: Actor;
  let payer: Actor;
  let stranger: Actor;

  beforeAll(async () => {
    anvil = await startAnvil();
    const [deployer, m, p, s] = anvil.accounts.map((a) => getAddress(a)) as [Address, Address, Address, Address];
    token = await anvil.deploy("MockUSD8", [], deployer);
    checkout = getAddress(await anvil.deploy("SettlarkCheckout", [token], deployer));
    for (const who of [p, s]) {
      const h = await anvil.wallet(deployer).writeContract({ address: token, abi: mockTokenAbi, functionName: "mint", args: [who, 10_000_000n], account: deployer, chain: undefined } as never);
      await anvil.publicClient.waitForTransactionReceipt({ hash: h });
      const a = await anvil.wallet(who).writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [checkout, 10_000_000n], account: who, chain: undefined } as never);
      await anvil.publicClient.waitForTransactionReceipt({ hash: a });
    }
    const db = await createTestDatabase();
    drop = db.drop;
    Object.assign(process.env, {
      DATABASE_URL: db.url,
      APP_ORIGIN: ORIGIN,
      CHAIN_ID: "31337",
      NEXT_PUBLIC_CHAIN_ID: "31337",
      RPC_URL: anvil.url,
      CHECKOUT_ADDRESS: checkout,
      NEXT_PUBLIC_CHECKOUT_ADDRESS: checkout,
      TUSD8_ADDRESS: token,
      NEXT_PUBLIC_TUSD8_ADDRESS: token,
      SETTLARK_ENV: "development",
      SETTLARK_RATE_LIMIT: "off",
    });
    ({ handleApi } = await import("../src/server/api"));
    ({ HttpError } = (await import("../src/server/http")) as never);
    const postgres = (await import("postgres")).default;
    sql = postgres(db.url, { max: 2, onnotice: () => {} });
    merchant = await walletActor(m);
    payer = await walletActor(p);
    stranger = await walletActor(s);
    expect((await call(payer, "POST", "usernames/claim", { handle: "lc_payer" })).status).toBe(200);
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
    await drop?.();
    await anvil?.stop();
  });

  async function draft(extra: Record<string, unknown> = {}) {
    const res = await call(merchant, "POST", "invoices/send", { to: "@lc_payer", lines: LINES, idempotencyKey: `k-${randomBytes(8).toString("hex")}`, ...extra });
    expect(res.status).toBe(200);
    return res.body.invoice as Record<string, any>;
  }

  async function publish(inv: Record<string, any>) {
    const hash = await send(merchant.address, "create", [inv.paymentRef, inv.expectedPayer, BigInt(inv.amount), BigInt(inv.publishExpiry), inv.termsHash]);
    expect((await call(merchant, "POST", `invoices/${inv.id}/publishing`, { txHash: hash })).body.invoice.status).toBe("publishing");
    await anvil.publicClient.waitForTransactionReceipt({ hash });
    const synced = await call(merchant, "POST", `invoices/${inv.id}/sync`, {});
    expect(synced.body.invoice.status).toBe("issued");
    return hash;
  }

  it("lists a registered merchant checkout and removes it after canonical payment", async () => {
    expect((await call(merchant, "POST", "org", { name: "Lifecycle merchant" })).status).toBe(200);
    expect((await call(merchant, "POST", "merchant-store", {
      name: "Lifecycle shop", slug: "lifecycle-shop", telegramEnabled: true,
    })).status).toBe(201);
    const item = await call(merchant, "POST", "merchant-store/products", { name: "Poster", kind: "physical", price: "0.02" });
    expect(item.status).toBe(201);
    const issued = await call(merchant, "POST", "checkouts", { amount: "0.02", recipient: merchant.address });
    expect(issued.status).toBe(200);
    const row = issued.body.checkout;
    const link = `merchant-store/products/${item.body.id}/checkout`;
    expect((await call(merchant, "POST", link, { checkout: issued.body.path })).status).toBe(409);
    const displayExpiry = Math.floor(Date.parse(row.expiresAt) / 1000) - 60;
    const registration = await send(merchant.address, "create", [row.paymentRef, OPEN, BigInt(row.amount), BigInt(displayExpiry), row.termsHash]);
    expect((await anvil.publicClient.waitForTransactionReceipt({ hash: registration })).status).toBe("success");
    expect((await call(merchant, "POST", link, { checkout: issued.body.path })).status).toBe(200);
    expect((await call(merchant, "GET", "merchant-store")).body.products[0].payPath).toBe(issued.body.path);
    const [stored] = await sql<{ merchant_available_until: Date }[]>`select merchant_available_until from checkouts where id = ${row.id}`;
    expect(stored!.merchant_available_until.getTime()).toBe(displayExpiry * 1000);
    expect((await call(merchant, "PATCH", `merchant-store/products/${item.body.id}`, { active: true })).status).toBe(200);
    const publicRoute = "public/merchant-store/lifecycle-shop?channel=telegram";
    expect((await call(null, "GET", publicRoute)).body.products[0].payPath).toBe(issued.body.path);
    const hash = await send(payer.address, "pay", [row.paymentId, merchant.address, BigInt(row.amount), row.termsHash]);
    expect((await anvil.publicClient.waitForTransactionReceipt({ hash })).status).toBe("success");
    await mine();
    const confirmed = await call(payer, "POST", "payments/confirm", { kind: "checkout", id: row.id, txHash: hash });
    expect(confirmed.body.status).toBe("confirmed");
    expect((await call(null, "GET", publicRoute)).body.products[0].payPath).toBeNull();
  });

  it("creates drafts idempotently and hides them from the payer until the chain has the terms", async () => {
    const key = `k-${randomBytes(8).toString("hex")}`;
    const a = await call(merchant, "POST", "invoices/send", { to: "@lc_payer", lines: LINES, idempotencyKey: key });
    const b = await call(merchant, "POST", "invoices/send", { to: "@lc_payer", lines: LINES, idempotencyKey: key });
    expect(a.body.invoice.status).toBe("draft");
    expect(b.body.replayed).toBe(true);
    expect(b.body.invoice.id).toBe(a.body.invoice.id);
    expect((await sql`select count(*)::int as n from invoices where idempotency_key = ${key}`)[0]!.n).toBe(1);
    expect((await call(merchant, "POST", "invoices/send", { to: "@lc_payer", lines: LINES })).body.code).toBe("idempotency");
    // Bound to the payer wallet on chain.
    expect(a.body.invoice.expectedPayer).toBe(payer.address);
    expect(a.body.invoice.restrictedTo).toBe(payer.address);
    const received = await call(payer, "GET", "invoices/received");
    expect(received.body.invoices.map((i: { id: string }) => i.id)).not.toContain(a.body.invoice.id);
    expect((await call(payer, "GET", `invoices/detail/${a.body.invoice.id}`)).status).toBe(404);
    await publish(a.body.invoice);
    expect((await call(payer, "GET", "invoices/received")).body.invoices.map((i: { id: string }) => i.id)).toContain(a.body.invoice.id);
  });

  it("recovers a stuck publish whose transaction reverted back to draft", async () => {
    const inv = await draft();
    // Wrong expiry (in the past) makes create revert; force gas so the revert is mined.
    const hash = await send(merchant.address, "create", [inv.paymentRef, inv.expectedPayer, BigInt(inv.amount), 1n, inv.termsHash], 300_000n);
    expect((await call(merchant, "POST", `invoices/${inv.id}/publishing`, { txHash: hash })).body.invoice.status).toBe("publishing");
    const receipt = await anvil.publicClient.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe("reverted");
    const synced = await call(merchant, "POST", `invoices/${inv.id}/sync`, {});
    expect(synced.body.invoice.status).toBe("draft");
    expect(synced.body.invoice.lastSyncError).toMatch(/reverted/);
    // A tx that publishes a different payer binding is refused as this invoice's publication.
    const other = await send(merchant.address, "create", [inv.paymentRef, OPEN, BigInt(inv.amount), BigInt(inv.publishExpiry), inv.termsHash]);
    expect((await call(merchant, "POST", `invoices/${inv.id}/publishing`, { txHash: other })).body.code).toBe("wrong_payer");
    // ...and even if it landed, sync will not mark it issued (on-chain binding differs from the record).
    await anvil.publicClient.waitForTransactionReceipt({ hash: other });
    const bad = await call(merchant, "POST", `invoices/${inv.id}/sync`, {});
    expect(bad.body.invoice.status).toBe("draft");
    expect(bad.body.invoice.lastSyncError).toMatch(/payer binding/);
  });

  it("restricts a recipient-specific invoice to the payer wallet on chain and records who actually paid", async () => {
    const inv = await draft();
    await publish(inv);
    const chain = (await anvil.publicClient.readContract({ address: checkout, abi: checkoutAbi, functionName: "invoices", args: [inv.paymentId] })) as readonly unknown[];
    expect(chain[1]).toBe(payer.address);
    // Wrong wallet: simulation and a mined attempt both fail with UnexpectedPayer.
    await expect(anvil.publicClient.simulateContract({ address: checkout, abi: checkoutAbi, functionName: "pay", args: [inv.paymentId, merchant.address, BigInt(inv.amount), inv.termsHash], account: stranger.address })).rejects.toThrow(/UnexpectedPayer/);
    const wrong = await send(stranger.address, "pay", [inv.paymentId, merchant.address, BigInt(inv.amount), inv.termsHash], 300_000n);
    expect((await anvil.publicClient.waitForTransactionReceipt({ hash: wrong })).status).toBe("reverted");
    // Right wallet pays.
    const paid = await send(payer.address, "pay", [inv.paymentId, merchant.address, BigInt(inv.amount), inv.termsHash]);
    const publicToken = String(inv.publicPath).split("/").pop()!;
    expect((await call(null, "POST", `public/invoices/${publicToken}/payment-submitted`, { txHash: paid })).body.pendingPayTxHash).toBe(paid);
    await anvil.publicClient.waitForTransactionReceipt({ hash: paid });
    expect((await call(null, "POST", "payments/confirm", { kind: "invoice", id: inv.id, txHash: paid })).status).toBe(202);
    await mine();
    const confirmed = await call(null, "POST", "payments/confirm", { kind: "invoice", id: inv.id, txHash: paid });
    expect(confirmed.body.status).toBe("confirmed");
    const detail = await call(merchant, "GET", `invoices/detail/${inv.id}`);
    expect(detail.body.invoice).toMatchObject({ status: "paid", txHash: paid, pendingPayTxHash: null });
    expect(detail.body.invoice.paidBy.address).toBe(payer.address);
    expect(detail.body.invoice.to.address).toBe(payer.address);
    expect(detail.body.viewer).toBe("merchant");
    expect((await call(payer, "GET", `invoices/detail/${inv.id}`)).body.viewer).toBe("payer");
    const activity = await call(payer, "GET", "activity");
    expect(activity.body.items.some((i: { kind: string; invoice: { id: string } }) => i.kind === "payment_sent" && i.invoice.id === inv.id)).toBe(true);
  });

  it("never cancels a published invoice DB-only; Checkout.cancel makes it unpayable and then it is cancelled", async () => {
    const inv = await draft();
    await publish(inv);
    const refused = await call(merchant, "POST", `invoices/void/${inv.id}`, {});
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "onchain_cancel_required", paymentId: inv.paymentId, checkout });
    expect((await sql`select status from invoices where id = ${inv.id}`)[0]!.status).toBe("issued");
    // The payer can't mark someone else's cancel; only the creator's own Checkout.cancel is accepted.
    const hash = await send(merchant.address, "cancel", [inv.paymentId]);
    expect((await call(payer, "POST", `invoices/${inv.id}/cancelling`, { txHash: hash })).status).toBe(404);
    expect((await call(merchant, "POST", `invoices/${inv.id}/cancelling`, { txHash: hash })).body.invoice.status).toBe("cancelling");
    await anvil.publicClient.waitForTransactionReceipt({ hash });
    // Not final yet (5 blocks): still cancelling.
    expect((await call(merchant, "POST", `invoices/${inv.id}/sync`, {})).body.invoice.status).toBe("cancelling");
    await mine();
    const done = await call(merchant, "POST", `invoices/${inv.id}/sync`, {});
    expect(done.body.invoice).toMatchObject({ status: "cancelled", cancelTxHash: hash });
    await expect(anvil.publicClient.simulateContract({ address: checkout, abi: checkoutAbi, functionName: "pay", args: [inv.paymentId, merchant.address, BigInt(inv.amount), inv.termsHash], account: payer.address })).rejects.toThrow(/IsCancelled/);
  });

  it("discards an unpublished draft without the chain, and reconciles a payment the API was never told about", async () => {
    const d = await draft();
    expect((await call(merchant, "POST", `invoices/void/${d.id}`, {})).body).toMatchObject({ status: "cancelled", onchain: false });
    const open = await call(merchant, "POST", "invoices/send", { openLink: true, lines: LINES, idempotencyKey: `k-${randomBytes(8).toString("hex")}` });
    const inv = open.body.invoice;
    expect(inv.expectedPayer).toBe(OPEN);
    await publish(inv);
    const paid = await send(stranger.address, "pay", [inv.paymentId, merchant.address, BigInt(inv.amount), inv.termsHash]);
    await anvil.publicClient.waitForTransactionReceipt({ hash: paid });
    await mine();
    const publicToken = String(inv.publicPath).split("/").pop()!;
    const synced = await call(null, "POST", `public/invoices/${publicToken}/sync`, {});
    expect(synced.body.status).toBe("paid");
    const row = (await sql`select status, paid_by_address from invoices where id = ${inv.id}`)[0]!;
    expect(row).toMatchObject({ status: "paid", paid_by_address: stranger.address });
  });

  it("keeps recipient-specific invoice details private on the public link", async () => {
    const inv = await draft({ note: "Secret retainer terms", senderDetails: "ACME Ltd, 1 Main St" });
    await publish(inv);
    const publicToken = String(inv.publicPath).split("/").pop()!;
    expect(publicToken.length).toBeGreaterThanOrEqual(21); // 128-bit random, base64url
    const anon = await call(null, "GET", `public/invoices/${publicToken}`);
    expect(anon.body.invoice).toMatchObject({ redacted: true, memo: "", senderDetails: null, payerAddress: null, amount: inv.amount, restrictedTo: payer.address });
    expect(anon.body.lines).toEqual([]);
    expect(JSON.stringify(anon.body)).not.toContain("Secret retainer");
    expect(JSON.stringify(anon.body)).not.toContain("ACME");
    const outsider = await call(stranger, "GET", `public/invoices/${publicToken}`);
    expect(outsider.body.invoice.redacted).toBe(true);
    const billed = await call(payer, "GET", `public/invoices/${publicToken}`);
    expect(billed.body.invoice).toMatchObject({ redacted: false, memo: "Secret retainer terms", senderDetails: "ACME Ltd, 1 Main St" });
    expect(billed.body.lines).toHaveLength(1);
    // Explicit sharing control: the creator can make a recipient-specific invoice's details public.
    const shared = await draft({ detailsPublic: true, note: "Shareable" });
    await publish(shared);
    const sharedPub = await call(null, "GET", `public/invoices/${String(shared.publicPath).split("/").pop()}`);
    expect(sharedPub.body.invoice).toMatchObject({ redacted: false, memo: "Shareable" });
  });

  it("labels the network fee as an estimate and simulates the payer's call when possible", async () => {
    const inv = await draft();
    await publish(inv);
    const res = await call(null, "GET", `fees/estimate?amount=${inv.amount}&payer=${payer.address}&paymentId=${inv.paymentId}&merchant=${merchant.address}&termsHash=${inv.termsHash}`);
    expect(res.body).toMatchObject({ basis: "simulation", guaranteed: false, needsApproval: false });
    expect(res.body.label).toMatch(/^Estimated network fee/);
    expect(res.body.label).toMatch(/Not a guaranteed maximum/);
    expect(res.body.label).not.toMatch(/upper bound/);
  });
});
